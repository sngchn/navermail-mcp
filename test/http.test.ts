import { beforeEach, describe, expect, it } from 'vitest';
import { CimdResolver } from '../src/auth/cimd.js';
import { pkceS256 } from '../src/auth/tokens.js';
import type { HttpConfig } from '../src/config.js';
import { createApp } from '../src/http/app.js';
import { ImapPool } from '../src/mail/pool.js';
import { MailService } from '../src/mail/service.js';
import { FakeImap, addMessage, asImap, naverLikeState, type FakeState } from './fake-imap.js';

const BASE = 'https://mail-mcp.example.com';
const CLAUDE_CB = 'https://claude.ai/api/mcp/auth_callback';
const OWNER_PASSWORD = 'correct horse battery staple';
const STATIC = 's'.repeat(40);

const baseConfig: HttpConfig = {
  MAIL_ACCESS_MODE: 'full',
  ALLOWED_ORIGINS: [],
  PORT: 0,
  HOST: '127.0.0.1',
  PUBLIC_URL: BASE,
  AUTH_SECRET: 'a'.repeat(48),
  OWNER_PASSWORD,
  MCP_STATIC_TOKEN: STATIC,
  STRICT_REDIRECTS: false,
  EXTRA_REDIRECT_URIS: [],
  ACCESS_TOKEN_TTL_SEC: 3600,
  REFRESH_TOKEN_TTL_SEC: 86400,
};

function build(config: Partial<HttpConfig> = {}, cimd?: CimdResolver) {
  const state: FakeState = naverLikeState();
  addMessage(state, 'INBOX', {
    from: { address: 'news@shop.com' },
    subject: '[광고] 세일',
    date: new Date('2026-12-01T00:00:00Z'),
  });
  addMessage(state, 'INBOX', {
    from: { address: 'news@shop.com' },
    subject: '[광고] 쿠폰',
    date: new Date('2026-12-02T00:00:00Z'),
  });
  addMessage(state, 'INBOX', {
    from: { address: 'boss@corp.com' },
    subject: '회의',
    date: new Date('2026-12-03T00:00:00Z'),
  });
  const pool = new ImapPool(() => asImap(new FakeImap(state)), 0);
  const app = createApp({
    config: { ...baseConfig, ...config },
    mail: new MailService(pool, { accessMode: config.MAIL_ACCESS_MODE ?? 'full' }),
    cimd,
  });
  const req = (path: string, init?: RequestInit) => app.request(`${BASE}${path}`, init);
  return { app, state, req };
}

const form = (data: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(data).toString(),
});

const rpc = (token: string, method: string, params: unknown = {}, id = 1) => ({
  method: 'POST',
  headers: {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  },
  body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
});

/** 클라이언트 등록 → 승인 → 토큰 교환까지 실제 클라이언트처럼 진행 */
async function oauthFlow(req: ReturnType<typeof build>['req'], redirectUri = CLAUDE_CB) {
  const reg = await req('/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirectUri] }),
  });
  expect(reg.status).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = 'v'.repeat(50);
  const params = {
    response_type: 'code',
    client_id,
    redirect_uri: redirectUri,
    code_challenge: pkceS256(verifier),
    code_challenge_method: 'S256',
    state: 'xyz',
    scope: 'mail',
  };
  const approve = await req('/authorize', form({ ...params, password: OWNER_PASSWORD, action: 'approve' }));
  expect(approve.status).toBe(302);
  const location = new URL(approve.headers.get('location')!);
  expect(location.origin + location.pathname).toBe(redirectUri);
  expect(location.searchParams.get('state')).toBe('xyz');
  const code = location.searchParams.get('code')!;
  return { client_id, verifier, code, params };
}

async function exchange(req: ReturnType<typeof build>['req'], f: Awaited<ReturnType<typeof oauthFlow>>) {
  return req(
    '/token',
    form({
      grant_type: 'authorization_code',
      code: f.code,
      code_verifier: f.verifier,
      client_id: f.client_id,
      redirect_uri: f.params.redirect_uri,
    }),
  );
}

describe('OAuth 디스커버리', () => {
  it('보호 리소스와 인가 서버 메타데이터를 제공해요', async () => {
    const { req } = build();
    const pr = await (await req('/.well-known/oauth-protected-resource')).json();
    expect(pr).toMatchObject({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
    const as = (await (await req('/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
    expect(as).toMatchObject({
      issuer: BASE,
      registration_endpoint: `${BASE}/register`,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
    });
    expect(as.token_endpoint_auth_methods_supported).toContain('none');
  });

  it('토큰 없이 /mcp를 부르면 401과 resource_metadata 안내를 줘요', async () => {
    const { req } = build();
    const res = await req('/mcp', { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain(
      `resource_metadata="${BASE}/.well-known/oauth-protected-resource"`,
    );
  });
});

describe('서버 주소(/)', () => {
  it('브라우저로 열면 커넥터에 넣을 /mcp 주소를 보여줘요', async () => {
    const { req } = build();
    const res = await req('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`${BASE}/mcp`);
  });

  it('/mcp 없이 MCP 요청을 보내면 올바른 주소를 알려줘요', async () => {
    const { req } = build();
    const res = await req('/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error_description: string }).error_description).toContain(`${BASE}/mcp`);
  });
});

describe('OAuth 흐름', () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(() => {
    ctx = build();
  });

  it('승인 화면은 앱 이름과 이동할 주소를 보여줘요', async () => {
    const reg = await ctx.req('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: '<b>Claude</b>', redirect_uris: [CLAUDE_CB] }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const q = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: CLAUDE_CB,
      code_challenge: 'x',
      code_challenge_method: 'S256',
    });
    const page = await ctx.req(`/authorize?${q}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    const html = await page.text();
    expect(html).toContain('&lt;b&gt;Claude&lt;/b&gt;'); // HTML 이스케이프
    expect(html).toContain('claude.ai');
    expect(html).not.toContain('처음 보는 주소');
    // 비밀번호 칸에서 Enter를 누르면 첫 번째 제출 버튼이 눌리니, 승인이 먼저 와야 해요
    expect(html.match(/<button type="submit" name="action" value="(\w+)"/)?.[1]).toBe('approve');
  });

  it('승인 화면 CSP가 redirect 주소로 돌아가는 걸 막지 않아요', async () => {
    // Chrome은 폼 제출 뒤 리다이렉트에도 form-action을 적용해서, 'self'만 있으면 승인 후 이동이 막혀요
    const f = await oauthFlow(ctx.req);
    const page = await ctx.req(`/authorize?${new URLSearchParams(f.params)}`);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("form-action 'self' https://claude.ai;");
  });

  it('전체 흐름: 등록 → 승인 → 토큰 → MCP 호출', async () => {
    const f = await oauthFlow(ctx.req);
    const tok = await exchange(ctx.req, f);
    expect(tok.status).toBe(200);
    const tokens = (await tok.json()) as { access_token: string; refresh_token: string; token_type: string };
    expect(tokens.token_type).toBe('Bearer');

    const init = await ctx.req(
      '/mcp',
      rpc(tokens.access_token, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      }),
    );
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as { result: { serverInfo: { name: string }; instructions: string } };
    expect(initBody.result.serverInfo.name).toBe('naver-mail-mcp');
    expect(initBody.result.instructions).toContain('expectedCount');
  });

  it('비밀번호가 틀리면 코드를 주지 않고, 반복하면 잠가요', async () => {
    const reg = await ctx.req('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE_CB] }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const p = {
      response_type: 'code',
      client_id,
      redirect_uri: CLAUDE_CB,
      code_challenge: 'c',
      code_challenge_method: 'S256',
      action: 'approve',
    };
    const bad = await ctx.req('/authorize', {
      ...form({ ...p, password: 'nope' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '1.2.3.4' },
    });
    expect(bad.status).toBe(401);
    const badHtml = await bad.text();
    expect(badHtml).toContain('비밀번호가 맞지 않아요');
    expect(badHtml).not.toContain('번 더 틀리면'); // 처음엔 겁주지 않아요
    for (let i = 0; i < 4; i++) {
      await ctx.req('/authorize', {
        ...form({ ...p, password: 'nope' }),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '1.2.3.4' },
      });
    }
    const sixth = await ctx.req('/authorize', {
      ...form({ ...p, password: 'nope' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '1.2.3.4' },
    });
    expect(await sixth.text()).toContain('2번 더 틀리면 15분 동안 잠겨요');
    for (let i = 0; i < 2; i++) {
      await ctx.req('/authorize', {
        ...form({ ...p, password: 'nope' }),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '1.2.3.4' },
      });
    }
    const locked = await ctx.req('/authorize', {
      ...form({ ...p, password: OWNER_PASSWORD }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '1.2.3.4' },
    });
    expect(locked.status).toBe(429);
  });

  it('거부를 누르면 access_denied로 돌려보내요', async () => {
    const f = await oauthFlow(ctx.req);
    const res = await ctx.req('/authorize', form({ ...f.params, action: 'deny' }));
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('access_denied');
  });

  it('PKCE가 틀리거나 코드를 두 번 쓰면 거부해요', async () => {
    const f = await oauthFlow(ctx.req);
    const wrong = await ctx.req(
      '/token',
      form({ grant_type: 'authorization_code', code: f.code, code_verifier: 'w'.repeat(50), client_id: f.client_id }),
    );
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toBe('invalid_grant');

    expect((await exchange(ctx.req, f)).status).toBe(200);
    const reuse = await exchange(ctx.req, f);
    expect(reuse.status).toBe(400);
  });

  it('다른 클라이언트의 코드는 쓸 수 없어요', async () => {
    const f = await oauthFlow(ctx.req);
    const other = await oauthFlow(ctx.req);
    const res = await ctx.req(
      '/token',
      form({ grant_type: 'authorization_code', code: f.code, code_verifier: f.verifier, client_id: other.client_id }),
    );
    expect(res.status).toBe(400);
  });

  it('refresh 토큰은 회전되고, 이미 쓴 것은 다시 못 써요', async () => {
    const f = await oauthFlow(ctx.req);
    const t1 = (await (await exchange(ctx.req, f)).json()) as { refresh_token: string };
    const r1 = await ctx.req(
      '/token',
      form({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: f.client_id }),
    );
    expect(r1.status).toBe(200);
    const t2 = (await r1.json()) as { refresh_token: string; access_token: string };
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    const again = await ctx.req(
      '/token',
      form({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: f.client_id }),
    );
    expect(again.status).toBe(400);
    expect(((await again.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('client_secret_basic으로 등록한 클라이언트는 비밀값이 맞아야 해요', async () => {
    const reg = await ctx.req('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CLAUDE_CB], token_endpoint_auth_method: 'client_secret_basic' }),
    });
    const { client_id, client_secret } = (await reg.json()) as { client_id: string; client_secret: string };
    expect(client_secret).toBeTruthy();
    const verifier = 'q'.repeat(50);
    const approve = await ctx.req(
      '/authorize',
      form({
        response_type: 'code',
        client_id,
        redirect_uri: CLAUDE_CB,
        code_challenge: pkceS256(verifier),
        code_challenge_method: 'S256',
        password: OWNER_PASSWORD,
        action: 'approve',
      }),
    );
    const code = new URL(approve.headers.get('location')!).searchParams.get('code')!;
    const basic = (secret: string) =>
      `Basic ${Buffer.from(`${encodeURIComponent(client_id)}:${encodeURIComponent(secret)}`).toString('base64')}`;
    const bad = await ctx.req('/token', {
      ...form({ grant_type: 'authorization_code', code, code_verifier: verifier }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic('wrong') },
    });
    expect(bad.status).toBe(401);
    const good = await ctx.req('/token', {
      ...form({ grant_type: 'authorization_code', code, code_verifier: verifier }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic(client_secret) },
    });
    expect(good.status).toBe(200);
  });

  it('처음 보는 redirect 주소는 경고하고, 위험한 주소는 등록부터 거부해요', async () => {
    const f = await (async () => {
      const reg = await ctx.req('/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redirect_uris: ['https://unknown.example/cb'] }),
      });
      return (await reg.json()) as { client_id: string };
    })();
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: f.client_id,
      redirect_uri: 'https://unknown.example/cb',
      code_challenge: 'x',
      code_challenge_method: 'S256',
    });
    expect(await (await ctx.req(`/authorize?${q}`)).text()).toContain('처음 보는 주소');

    const bad = await ctx.req('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'] }),
    });
    expect(bad.status).toBe(400);
  });

  it('STRICT_REDIRECTS면 신뢰 목록 밖 주소를 거부해요', async () => {
    const strict = build({ STRICT_REDIRECTS: true });
    const reg = await strict.req('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: ['https://unknown.example/cb'] }),
    });
    expect(reg.status).toBe(400);
    await oauthFlow(strict.req, 'https://chatgpt.com/connector_platform_oauth_redirect');
  });

  it('연결 정보를 확인하지 못하면 다음에 할 일을 알려줘요', async () => {
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: 'nm_c.forged',
      redirect_uri: CLAUDE_CB,
      code_challenge: 'c',
      code_challenge_method: 'S256',
    });
    const page = await ctx.req(`/authorize?${q}`);
    expect(page.status).toBe(400);
    const html = await page.text();
    expect(html).toContain('연결 정보를 확인하지 못했어요');
    expect(html).toContain('처음부터 다시 시작');
  });

  it('등록된 것과 다른 redirect_uri로는 승인 화면도 열리지 않아요', async () => {
    const f = await oauthFlow(ctx.req);
    const q = new URLSearchParams({ ...f.params, redirect_uri: 'https://evil.example/cb' });
    expect((await ctx.req(`/authorize?${q}`)).status).toBe(400);
  });

  it('PKCE 없이 오면 클라이언트로 오류를 돌려보내요', async () => {
    const f = await oauthFlow(ctx.req);
    const q = new URLSearchParams({ ...f.params, code_challenge_method: 'plain' });
    const res = await ctx.req(`/authorize?${q}`);
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('invalid_request');
  });
});

describe('CIMD (Client ID Metadata Document)', () => {
  it('URL client_id의 메타데이터를 받아 등록 없이 연결해요', async () => {
    const clientId = 'https://client.example/oauth/metadata.json';
    const fetcher = async (url: string) => {
      expect(url).toBe(clientId);
      return new Response(
        JSON.stringify({ client_id: clientId, client_name: 'CIMD 앱', redirect_uris: ['http://localhost/callback'] }),
      );
    };
    const cimd = new CimdResolver(fetcher, async () => ['93.184.216.34']);
    const { req } = build({}, cimd);
    const verifier = 'c'.repeat(50);
    const params = {
      response_type: 'code',
      client_id: clientId,
      redirect_uri: 'http://localhost:4567/callback',
      code_challenge: pkceS256(verifier),
      code_challenge_method: 'S256',
    };
    const page = await req(`/authorize?${new URLSearchParams(params)}`);
    expect(await page.text()).toContain('CIMD 앱');
    const approve = await req('/authorize', form({ ...params, password: OWNER_PASSWORD, action: 'approve' }));
    const code = new URL(approve.headers.get('location')!).searchParams.get('code')!;
    const tok = await req(
      '/token',
      form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId }),
    );
    expect(tok.status).toBe(200);
  });

  it('사설망을 가리키는 client_id는 거부해요', async () => {
    const cimd = new CimdResolver(
      async () => new Response('{}'),
      async () => ['10.0.0.5'],
    );
    const { req } = build({}, cimd);
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: 'https://internal.example/meta',
      redirect_uri: 'http://localhost/cb',
      code_challenge: 'x',
      code_challenge_method: 'S256',
    });
    expect((await req(`/authorize?${q}`)).status).toBe(400);
  });

  it('메타데이터의 client_id가 주소와 다르면 거부해요', async () => {
    const cimd = new CimdResolver(
      async () =>
        new Response(JSON.stringify({ client_id: 'https://other.example/x', redirect_uris: ['http://localhost/cb'] })),
      async () => ['93.184.216.34'],
    );
    const { req } = build({}, cimd);
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: 'https://client.example/meta',
      redirect_uri: 'http://localhost/cb',
      code_challenge: 'x',
      code_challenge_method: 'S256',
    });
    expect((await req(`/authorize?${q}`)).status).toBe(400);
  });
});

describe('CIMD 내장 사본', () => {
  it('Claude 메타데이터를 받아오지 못해도 내장 사본으로 승인 화면을 보여줘요', async () => {
    const cimd = new CimdResolver(
      async () => new Response('blocked', { status: 403 }),
      async () => ['104.18.0.1'],
    );
    const { req } = build({}, cimd);
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: pkceS256('d'.repeat(50)),
      code_challenge_method: 'S256',
    });
    const page = await req(`/authorize?${q}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Claude');
  });

  it('내장 사본으로 넘어가면 한동안 다시 받아오지 않아요', async () => {
    let calls = 0;
    const cimd = new CimdResolver(
      async () => {
        calls++;
        return new Response('blocked', { status: 403 });
      },
      async () => ['104.18.0.1'],
    );
    const id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
    await cimd.resolve(id);
    await cimd.resolve(id);
    expect(calls).toBe(1);
  });

  it('모르는 클라이언트는 받아오기에 실패하면 그대로 거부해요', async () => {
    const cimd = new CimdResolver(
      async () => new Response('blocked', { status: 403 }),
      async () => ['104.18.0.1'],
    );
    const { req } = build({}, cimd);
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: 'https://client.example/meta',
      redirect_uri: 'http://localhost/cb',
      code_challenge: 'x',
      code_challenge_method: 'S256',
    });
    expect((await req(`/authorize?${q}`)).status).toBe(400);
  });
});

describe('MCP 도구 (HTTP)', () => {
  it('고정 토큰으로도 접속하고, 도구마다 읽기/파괴 힌트가 붙어 있어요', async () => {
    const { req } = build();
    const res = await req('/mcp', rpc(STATIC, 'tools/list'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: { name: string; annotations: Record<string, boolean> }[] } };
    const tools = Object.fromEntries(body.result.tools.map((t) => [t.name, t.annotations]));
    expect(Object.keys(tools).sort()).toEqual(
      [
        'list_folders',
        'mark_emails',
        'move_emails',
        'move_to_trash',
        'preview_trash_by_search',
        'read_email',
        'search_emails',
        'trash_by_search',
        'undo_move',
      ].sort(),
    );
    for (const name of ['list_folders', 'search_emails', 'read_email', 'preview_trash_by_search']) {
      expect(tools[name]).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
    for (const name of ['move_to_trash', 'trash_by_search']) {
      expect(tools[name]).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    }
    expect(tools.move_emails).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it('검색 → 미리보기 → 일괄 휴지통 이동을 도구로 해요', async () => {
    const { req, state } = build();
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await req('/mcp', rpc(STATIC, 'tools/call', { name, arguments: args }));
      const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
      return {
        data: body.result.isError ? body.result.content[0]!.text : JSON.parse(body.result.content[0]!.text),
        isError: body.result.isError,
      };
    };

    const search = await call('search_emails', { subject: '광고' });
    expect(search.data.total).toBe(2);

    const preview = await call('preview_trash_by_search', { subject: '광고' });
    expect(preview.data).toMatchObject({ matchCount: 2, dryRun: true });
    expect(state.folders.get('INBOX')!.messages.size).toBe(3);

    const mismatch = await call('trash_by_search', {
      subject: '광고',
      previewToken: preview.data.previewToken,
      expectedCount: 5,
    });
    expect(mismatch.isError).toBe(true);

    const done = await call('trash_by_search', {
      subject: '광고',
      previewToken: preview.data.previewToken,
      expectedCount: 2,
    });
    expect(done.data).toMatchObject({ moved: 2, trashFolder: '휴지통' });
    expect(state.folders.get('INBOX')!.messages.size).toBe(1);
  });

  it('잘못된 입력은 MCP 오류로 알려줘요', async () => {
    const { req } = build();
    const res = await req('/mcp', rpc(STATIC, 'tools/call', { name: 'search_emails', arguments: { since: '어제' } }));
    const body = (await res.json()) as { result?: { isError?: boolean }; error?: unknown };
    expect(body.error ?? body.result?.isError).toBeTruthy();
  });

  it('위조된 토큰은 거부해요', async () => {
    const { req } = build();
    const res = await req('/mcp', rpc('nm_a.e30.AAAA', 'tools/list'));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('invalid_token');
  });
});

describe('권한과 브라우저 경계', () => {
  it('Origin 없는 서버와 허용된 브라우저만 통과시켜요', async () => {
    const origin = 'http://localhost:6274';
    const { req } = build({ ALLOWED_ORIGINS: [origin] });
    const r = rpc(STATIC, 'tools/list');
    expect((await req('/mcp', r)).status).toBe(200);
    for (const key of [BASE, origin, 'null', 'https://unlisted.example.org']) {
      const res = await req('/mcp', { ...r, headers: { ...r.headers, origin: key } });
      const allowed = [BASE, origin].includes(key);
      expect(res.status).toBe(allowed ? 200 : 403);
      expect(res.headers.get('access-control-allow-origin')).toBe(allowed ? key : null);
    }
    expect((await req('/mcp', { method: 'OPTIONS', headers: { origin: 'https://unlisted.example.org' } })).status).toBe(403);
  });
  for (const [mode, count] of [
    ['readonly', 4],
    ['organize', 7],
    ['full', 9],
  ] as const) {
    it(mode + ' 모드에 맞게 도구와 출력 스키마를 공개해요', async () => {
      const { req, state } = build({ MAIL_ACCESS_MODE: mode });
      const body = (await (await req('/mcp', rpc(STATIC, 'tools/list'))).json()) as {
        result: { tools: { outputSchema: object }[] };
      };
      expect(body.result.tools).toHaveLength(count);
      expect(body.result.tools.every((t) => !!t.outputSchema)).toBe(true);
      if (mode !== 'full') {
        const res = (await (
          await req(
            '/mcp',
            rpc(STATIC, 'tools/call', {
              name: 'move_to_trash',
              arguments: { folder: 'INBOX', uidValidity: '1000', uids: [1] },
            }),
          )
        ).json()) as { error?: unknown; result?: { isError?: boolean } };
        expect(res.error ?? res.result?.isError).toBeTruthy();
        expect(state.folders.get('휴지통')!.messages.size).toBe(0);
      }
    });
  }
  it('요청 대상과 범위를 확인하고 읽기 토큰 권한을 제한해요', async () => {
    const { req } = build();
    const f = await oauthFlow(req);
    for (const override of [{ resource: 'https://different.example/mcp' }, { scope: 'unsupported' }] as Record<
      string,
      string
    >[]) {
      const result = await req(
        '/authorize',
        form({ ...f.params, password: OWNER_PASSWORD, action: 'approve', ...override }),
      );
      expect(new URL(result.headers.get('location')!).searchParams.has('error')).toBe(true);
    }
    const response = await req(
      '/authorize',
      form({ ...f.params, password: OWNER_PASSWORD, action: 'approve', scope: 'mail.read', resource: BASE + '/mcp' }),
    );
    const code = new URL(response.headers.get('location')!).searchParams.get('code')!;
    const token = (await (await exchange(req, { ...f, code })).json()) as { access_token: string };
    const list = (await (await req('/mcp', rpc(token.access_token, 'tools/list'))).json()) as {
      result: { tools: unknown[] };
    };
    expect(list.result.tools).toHaveLength(4);
  });
  it('공개 도구로 검색, 본문, 표시, 이동, 복구를 실행해요', async () => {
    const { req, state } = build();
    const uid = addMessage(state, 'INBOX', {
      date: new Date(),
      subject: 'test',
      from: { address: 'test@example.org' },
      parts: { '1': 'x'.repeat(700) },
    });
    const call = async (name: string, args: object) => {
      const result = (await (await req('/mcp', rpc(STATIC, 'tools/call', { name, arguments: args }))).json()) as {
        result: { isError?: boolean; structuredContent: Record<string, unknown>; content: { text: string }[] };
      };
      expect(result.result.isError).not.toBe(true);
      expect(result.result.structuredContent).toEqual(JSON.parse(result.result.content[0]!.text));
      return result.result.structuredContent;
    };
    expect((await call('list_folders', {})).folders).toHaveLength(5);
    const { folder, uidValidity } = await call('search_emails', { subject: 'test' });
    const target = { folder, uidValidity, uids: [uid] };
    const read = await call('read_email', { folder, uidValidity, uid, maxChars: 500 });
    expect(read.nextStartChar).toBe(500);
    expect((await call('read_email', { folder, uidValidity, uid, startChar: 500 })).body).toBe('x'.repeat(200));
    expect((await call('mark_emails', { ...target, flagged: true })).confirmed).toBe(1);
    const result = await call('move_to_trash', target);
    expect((await call('undo_move', { operationId: result.operationId })).confirmed).toBe(1);
  });
});
