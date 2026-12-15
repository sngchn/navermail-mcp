import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { HttpConfig } from '../config.js';
import type { CimdResolver } from '../auth/cimd.js';
import { createOAuth } from '../auth/oauth.js';
import { renderHomePage } from '../auth/page.js';
import { safeEqual } from '../auth/tokens.js';
import type { MailService } from '../mail/service.js';
import { createMcpServer } from '../mcp/server.js';

export interface AppOptions {
  config: HttpConfig;
  mail: MailService;
  cimd?: CimdResolver;
}

export function createApp({ config, mail, cimd }: AppOptions) {
  const oauth = createOAuth({ config, cimd });
  const app = new Hono();

  const origins = new Set([config.PUBLIC_URL, ...config.ALLOWED_ORIGINS]);
  app.use('/mcp', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin !== undefined && !origins.has(origin)) return c.json({ error: 'invalid_origin' }, 403);
    await next();
  });
  app.use(
    '*',
    cors({
      origin: [...origins],
      allowHeaders: ['authorization', 'content-type', 'mcp-protocol-version', 'mcp-session-id', 'last-event-id'],
      exposeHeaders: ['www-authenticate', 'mcp-session-id'],
    }),
  );
  // 요청 기록: 경로와 결과만 남기고, 주소 뒤 쿼리(코드·토큰이 들어 있을 수 있어요)와 본문은 남기지 않아요
  app.use('*', async (c, next) => {
    const started = Date.now();
    await next();
    if (c.req.path === '/healthz') return;
    console.log(`[http] ${c.req.method} ${c.req.path} ${c.res.status} ${Date.now() - started}ms`);
  });
  app.use('/register', bodyLimit({ maxSize: 16 * 1024 }));
  app.use('/token', bodyLimit({ maxSize: 16 * 1024 }));
  app.use('/authorize', bodyLimit({ maxSize: 16 * 1024 }));
  app.use('/mcp', bodyLimit({ maxSize: 1024 * 1024 }));

  // 서버 주소만 열었을 때 커넥터에 넣을 주소를 알려줘요
  app.get('/', (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    return c.html(renderHomePage(oauth.resource));
  });
  // 커넥터 주소에 /mcp를 빼먹으면 앱이 여기로 MCP 요청을 보내요
  app.post('/', (c) => {
    console.error(`[mcp] 서버 주소(/)로 MCP 요청이 왔어요. 커넥터 주소를 ${oauth.resource} 로 바꿔 주세요`);
    return c.json({ error: 'not_found', error_description: `MCP 주소는 ${oauth.resource} 예요 (끝에 /mcp)` }, 404);
  });
  app.get('/healthz', (c) => c.json({ ok: true }));

  app.route('/', oauth.app);

  app.all('/mcp', async (c) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const fixed = !!token && !!config.MCP_STATIC_TOKEN && safeEqual(token, config.MCP_STATIC_TOKEN);
    const grant = !fixed && token ? oauth.verifyAccessToken(token) : null;
    const authorized = fixed || grant;
    if (!authorized) {
      if (token) console.error(`[mcp] 토큰 거부: ${oauth.explainToken(token)}`);
      // 401 + resource_metadata 안내가 있어야 Claude·ChatGPT가 OAuth 로그인을 시작해요
      c.header('WWW-Authenticate', oauth.wwwAuthenticate(token ? 'invalid_token' : undefined));
      return c.json({ error: token ? 'invalid_token' : 'unauthorized' }, 401);
    }

    if (c.req.method !== 'POST') return c.body(null, 405, { Allow: 'POST' });
    // 무상태(stateless) 모드: 요청마다 가벼운 MCP 서버를 만들고, IMAP 연결은 MailService가 계속 재사용해요
    const server = createMcpServer(mail, fixed ? config.MAIL_ACCESS_MODE : (grant?.mode ?? 'readonly'));
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      void server.close();
    }
  });

  return app;
}
