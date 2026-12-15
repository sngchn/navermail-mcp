import { Hono, type Context } from 'hono';
import { createHmac } from 'node:crypto';
import type { AccessMode, HttpConfig } from '../config.js';
import { CimdResolver, isCimdClientId } from './cimd.js';
import { classifyRedirect, redirectMatches, type RedirectTrust } from './redirects.js';
import { renderConsentPage } from './page.js';
import { OneTimeRegistry, TokenSigner, nowSeconds, pkceS256, randomId, safeEqual } from './tokens.js';

/**
 * 1인용 OAuth 2.1 인가 서버.
 * - Dynamic Client Registration (RFC 7591)과 Client ID Metadata Document를 모두 지원해서
 *   Claude, ChatGPT, Cursor 등 MCP 표준 클라이언트가 그대로 붙어요.
 * - 사용자 계정 대신 "연결 비밀번호" 하나로 승인해요.
 * - 클라이언트·코드·토큰을 모두 서명 토큰으로 만들어 DB가 필요 없어요.
 */

export const SCOPE = 'mail';
const CODE_TTL_SEC = 120;
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const;
type AuthMethod = (typeof AUTH_METHODS)[number];

interface ClientInfo {
  clientId: string;
  name?: string;
  redirectUris: string[];
  authMethod: AuthMethod;
}

interface ClientPayload {
  ru: string[];
  nm?: string;
  am: AuthMethod;
  iat: number;
  /** 같은 정보로 여러 번 등록해도 서로 다른 client_id가 나오도록 */
  n: string;
  exp?: number;
}

interface CodePayload {
  cid: string;
  ru: string;
  cc: string;
  aud: string;
  sc: string;
  mode: AccessMode;
  jti: string;
  exp: number;
}

interface RefreshPayload {
  aud: string;
  cid: string;
  sc: string;
  mode: AccessMode;
  jti: string;
  exp: number;
}

export interface AccessPayload {
  cid: string;
  sc: string;
  mode: AccessMode;
  aud: string;
  exp: number;
}

export interface OAuthOptions {
  config: Pick<
    HttpConfig,
    | 'MAIL_ACCESS_MODE'
    | 'OAUTH_STATE_DIR'
    | 'PUBLIC_URL'
    | 'AUTH_SECRET'
    | 'OWNER_PASSWORD'
    | 'STRICT_REDIRECTS'
    | 'EXTRA_REDIRECT_URIS'
    | 'ACCESS_TOKEN_TTL_SEC'
    | 'REFRESH_TOKEN_TTL_SEC'
  >;
  cimd?: CimdResolver;
}

/** 비밀번호 무차별 대입 방지: IP별 + 전체 실패 횟수 제한 */
class LoginThrottle {
  private readonly perIp = new Map<string, number[]>();
  private global: number[] = [];
  constructor(
    private readonly windowMs = 15 * 60_000,
    private readonly ipLimit = 8,
    private readonly globalLimit = 30,
  ) {}

  blocked(ip: string, now = Date.now()): boolean {
    const cut = now - this.windowMs;
    this.global = this.global.filter((t) => t > cut);
    const list = (this.perIp.get(ip) ?? []).filter((t) => t > cut);
    if (list.length) this.perIp.set(ip, list);
    else this.perIp.delete(ip);
    return list.length >= this.ipLimit || this.global.length >= this.globalLimit;
  }

  fail(ip: string, now = Date.now()) {
    this.global.push(now);
    const list = this.perIp.get(ip) ?? [];
    if (this.perIp.size >= 1024) this.perIp.delete(this.perIp.keys().next().value!);
    list.push(now);
    this.perIp.set(ip, list);
  }

  /** 이 IP가 잠기기 전까지 남은 시도 횟수 (blocked 직후에 불러요) */
  remaining(ip: string): number {
    return Math.max(0, this.ipLimit - (this.perIp.get(ip)?.length ?? 0));
  }
}

export function createOAuth({ config, cimd = new CimdResolver() }: OAuthOptions) {
  const signer = new TokenSigner(config.AUTH_SECRET);
  const usedCodes = new OneTimeRegistry(config.OAUTH_STATE_DIR);
  const rotatedRefresh = usedCodes;
  const throttle = new LoginThrottle();
  const issuer = config.PUBLIC_URL;
  const resource = `${issuer}/mcp`;
  const clientSecretKey = createHmac('sha256', config.AUTH_SECRET).update('client-secret').digest();

  const clientSecretFor = (clientId: string) => createHmac('sha256', clientSecretKey).update(clientId).digest('base64url');

  const trustOf = (uri: string): RedirectTrust => {
    const t = classifyRedirect(uri, config.EXTRA_REDIRECT_URIS);
    return t === 'untrusted' && config.STRICT_REDIRECTS ? 'invalid' : t;
  };

  async function loadClient(clientId: string): Promise<ClientInfo | null> {
    if (!clientId) return null;
    if (isCimdClientId(clientId)) {
      try {
        const meta = await cimd.resolve(clientId);
        return { clientId, name: meta.client_name, redirectUris: meta.redirect_uris, authMethod: 'none' };
      } catch (err) {
        console.error('[oauth] client metadata 확인 실패');
        return null;
      }
    }
    const p = signer.verify<ClientPayload>('client', clientId);
    if (!p || !Array.isArray(p.ru)) return null;
    return { clientId, name: p.nm, redirectUris: p.ru, authMethod: p.am ?? 'none' };
  }

  const protectedResourceMetadata = {
    resource,
    authorization_servers: [issuer],
    scopes_supported: [SCOPE, 'mail.read'],
    bearer_methods_supported: ['header'],
    resource_name: 'Naver Mail MCP',
  };

  const authServerMetadata = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: [...AUTH_METHODS],
    scopes_supported: [SCOPE, 'mail.read'],
    client_id_metadata_document_supported: true,
  };

  const app = new Hono();

  // ── 디스커버리 ──────────────────────────────────────────────
  app.get('/.well-known/oauth-protected-resource', (c) => c.json(protectedResourceMetadata));
  app.get('/.well-known/oauth-protected-resource/mcp', (c) => c.json(protectedResourceMetadata));
  app.get('/.well-known/oauth-authorization-server', (c) => c.json(authServerMetadata));
  app.get('/.well-known/oauth-authorization-server/*', (c) => c.json(authServerMetadata));
  app.get('/.well-known/openid-configuration', (c) => c.json(authServerMetadata));

  // ── 동적 클라이언트 등록 (RFC 7591) ──────────────────────────
  app.post('/register', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return oauthError(c, 400, 'invalid_client_metadata', 'JSON 본문이 필요해요');
    }
    if (!body || typeof body !== 'object') return oauthError(c, 400, 'invalid_client_metadata', '등록 정보를 확인하세요.');
    const uris = body.redirect_uris;
    if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === 'string')) {
      return oauthError(c, 400, 'invalid_redirect_uri', 'redirect_uris가 필요해요');
    }
    const bad = (uris as string[]).find((u) => trustOf(u) === 'invalid');
    if (bad !== undefined) return oauthError(c, 400, 'invalid_redirect_uri', `허용되지 않는 redirect URI: ${bad}`);

    const requested = typeof body.token_endpoint_auth_method === 'string' ? body.token_endpoint_auth_method : 'none';
    if (!(AUTH_METHODS as readonly string[]).includes(requested))
      return oauthError(c, 400, 'invalid_client_metadata', '지원하지 않는 인증 방식이에요.');
    const authMethod = requested as AuthMethod;
    const name = typeof body.client_name === 'string' ? body.client_name.slice(0, 100) : undefined;
    const iat = nowSeconds();
    const clientId = signer.sign<ClientPayload>('client', {
      ru: uris as string[],
      nm: name,
      am: authMethod,
      iat,
      n: randomId(8),
    });

    if (clientId.length > 1500) return oauthError(c, 400, 'invalid_client_metadata', '등록 정보가 너무 길어요.');
    return c.json(
      {
        client_id: clientId,
        client_id_issued_at: iat,
        client_name: name,
        redirect_uris: uris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: authMethod,
        ...(authMethod === 'none' ? {} : { client_secret: clientSecretFor(clientId), client_secret_expires_at: 0 }),
      },
      201,
    );
  });

  // ── 인가: 연결 비밀번호 확인 화면 ────────────────────────────
  async function validateAuthorize(params: Record<string, string | undefined>) {
    const client = await loadClient(params.client_id ?? '');
    if (!client) {
      return {
        error: '이 앱의 연결 정보를 확인하지 못했어요.',
        hint: '앱(Claude 등)에서 커넥터 연결을 처음부터 다시 시작해 주세요. 서버의 AUTH_SECRET을 바꿨다면 커넥터를 지우고 다시 추가해야 해요.',
      } as const;
    }
    const redirectUri = params.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
    if (!redirectUri || !redirectMatches(client.redirectUris, redirectUri)) {
      return {
        error: '돌아갈 주소(redirect_uri)가 등록된 주소와 달라요.',
        hint: '앱에서 커넥터 연결을 처음부터 다시 시작해 주세요.',
      } as const;
    }
    const trust = trustOf(redirectUri);
    if (trust === 'invalid') {
      return {
        error: '허용되지 않는 돌아갈 주소(redirect_uri)예요.',
        hint: 'STRICT_REDIRECTS를 켰다면 EXTRA_REDIRECT_URIS에 이 앱의 주소를 추가해 주세요.',
      } as const;
    }
    // 여기부터는 redirect_uri가 확인됐으니 오류를 클라이언트에 돌려보낼 수 있어요
    if (params.resource !== undefined && params.resource !== resource)
      return { client, redirectUri, trust, redirectError: 'invalid_target' } as const;
    if (params.scope !== undefined && ![SCOPE, 'mail.read'].includes(params.scope))
      return { client, redirectUri, trust, redirectError: 'invalid_scope' } as const;
    if (params.response_type !== 'code')
      return { client, redirectUri, trust, redirectError: 'unsupported_response_type' } as const;
    if (!params.code_challenge || params.code_challenge_method !== 'S256') {
      return {
        client,
        redirectUri,
        trust,
        redirectError: 'invalid_request',
        redirectDesc: 'PKCE(S256)가 필요해요',
      } as const;
    }
    return { client, redirectUri, trust } as const;
  }

  const redirectWith = (c: Context, uri: string, params: Record<string, string | undefined>) => {
    const url = new URL(uri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
    return c.redirect(url.toString(), 302);
  };

  /**
   * 승인 화면 헤더.
   * 브라우저(Chrome 등)는 폼 제출 뒤 이어지는 리다이렉트에도 form-action을 적용해요.
   * 'self'만 두면 승인 후 claude.ai로 돌아가는 302가 막히니, 이미 확인한 redirect_uri 출처를 함께 허용해요.
   */
  const pageHeaders = (c: Context, redirectUri?: string) => {
    const formAction = ["'self'", redirectUri ? formActionSource(redirectUri) : undefined].filter(Boolean).join(' ');
    c.header('Cache-Control', 'no-store');
    c.header('X-Frame-Options', 'DENY');
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'`,
    );
    c.header('Referrer-Policy', 'no-referrer');
  };

  app.get('/authorize', async (c) => {
    const q = c.req.query();
    const v = await validateAuthorize(q);
    pageHeaders(c, 'error' in v ? undefined : v.redirectUri);
    if ('error' in v) return c.html(renderConsentPage({ fatal: v.error, hint: v.hint }), 400);
    if (v.redirectError) {
      return redirectWith(c, v.redirectUri, { error: v.redirectError, error_description: v.redirectDesc, state: q.state });
    }
    return c.html(
      renderConsentPage({
        mode: q.scope === 'mail.read' ? 'readonly' : config.MAIL_ACCESS_MODE,
        clientName: v.client.name,
        redirectUri: v.redirectUri,
        trusted: v.trust === 'trusted',
        hidden: {
          client_id: v.client.clientId,
          redirect_uri: v.redirectUri,
          response_type: 'code',
          code_challenge: q.code_challenge ?? '',
          code_challenge_method: 'S256',
          state: q.state ?? '',
          resource,
          scope: q.scope ?? SCOPE,
        },
      }),
    );
  });

  app.post('/authorize', async (c) => {
    const form = (await c.req.parseBody()) as Record<string, string>;
    const v = await validateAuthorize(form);
    pageHeaders(c, 'error' in v ? undefined : v.redirectUri);
    if ('error' in v) return c.html(renderConsentPage({ fatal: v.error, hint: v.hint }), 400);
    if (v.redirectError) {
      return redirectWith(c, v.redirectUri, {
        error: v.redirectError,
        error_description: v.redirectDesc,
        state: form.state || undefined,
      });
    }
    const hidden = {
      client_id: v.client.clientId,
      redirect_uri: v.redirectUri,
      response_type: 'code',
      code_challenge: form.code_challenge ?? '',
      code_challenge_method: 'S256',
      state: form.state ?? '',
      scope: form.scope ?? SCOPE,
    };
    const mode = form.scope === 'mail.read' ? 'readonly' : config.MAIL_ACCESS_MODE;
    const base = { mode, clientName: v.client.name, redirectUri: v.redirectUri, trusted: v.trust === 'trusted', hidden };

    if (form.action === 'deny') {
      return redirectWith(c, v.redirectUri, { error: 'access_denied', state: form.state || undefined });
    }

    const ip = clientIp(c);
    if (throttle.blocked(ip)) {
      return c.html(renderConsentPage({ ...base, error: '시도가 너무 많아서 잠겼어요. 15분 뒤에 다시 해 주세요.' }), 429);
    }
    if (!safeEqual(form.password ?? '', config.OWNER_PASSWORD)) {
      throttle.fail(ip);
      const left = throttle.remaining(ip);
      console.log(`[oauth] 연결 비밀번호 틀림 (남은 시도 ${left}번)`);
      const error =
        left === 0
          ? '비밀번호가 맞지 않아요. 시도가 너무 많아서 15분 동안 잠겼어요.'
          : `비밀번호가 맞지 않아요.${left <= 3 ? ` ${left}번 더 틀리면 15분 동안 잠겨요.` : ''}`;
      return c.html(renderConsentPage({ ...base, error }), 401);
    }

    const code = signer.sign('code', {
      cid: v.client.clientId,
      ru: v.redirectUri,
      cc: hidden.code_challenge,
      sc: hidden.scope,
      mode,
      aud: resource,
      jti: randomId(),
      exp: nowSeconds() + CODE_TTL_SEC,
    } satisfies CodePayload);
    // iss 파라미터(RFC 9207)는 메타데이터에 알리지 않은 채 보내면 거부하는 클라이언트가 있어 보내지 않아요
    console.log('[oauth] 승인 완료');
    return redirectWith(c, v.redirectUri, { code, state: form.state || undefined });
  });

  // ── 토큰 발급 ───────────────────────────────────────────────
  app.post('/token', async (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
    let form: Record<string, string>;
    try {
      form = (await c.req.parseBody()) as Record<string, string>;
    } catch {
      return oauthError(c, 400, 'invalid_request', '본문을 읽을 수 없어요');
    }

    if (form.resource !== undefined && form.resource !== resource)
      return oauthError(c, 400, 'invalid_target', '대상 주소가 달라요.');
    // client_secret_basic 지원
    let clientId = form.client_id;
    let clientSecret = form.client_secret;
    const basic = c.req.header('authorization');
    if (basic?.startsWith('Basic ')) {
      const decoded = Buffer.from(basic.slice(6), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx > 0) {
        try {
          clientId = decodeURIComponent(decoded.slice(0, idx));
          clientSecret = decodeURIComponent(decoded.slice(idx + 1));
        } catch {
          return oauthError(c, 401, 'invalid_client', '인증 정보를 읽을 수 없어요.');
        }
      }
    }
    if (!clientId) return oauthError(c, 401, 'invalid_client', 'client_id가 필요해요');
    const client = await loadClient(clientId);
    if (!client) return oauthError(c, 401, 'invalid_client', '알 수 없는 클라이언트예요');
    if (client.authMethod !== 'none' && !safeEqual(clientSecret ?? '', clientSecretFor(client.clientId))) {
      return oauthError(c, 401, 'invalid_client', 'client_secret이 맞지 않아요');
    }

    if (form.grant_type === 'authorization_code') {
      const p = signer.verify<CodePayload>('code', form.code ?? '');
      if (!p || p.aud !== resource || p.cid !== client.clientId || (form.scope !== undefined && form.scope !== p.sc))
        return oauthError(c, 400, 'invalid_grant', '코드가 유효하지 않거나 만료됐어요');
      if (form.redirect_uri && form.redirect_uri !== p.ru)
        return oauthError(c, 400, 'invalid_grant', 'redirect_uri가 달라요');
      if (!form.code_verifier || pkceS256(form.code_verifier) !== p.cc) {
        return oauthError(c, 400, 'invalid_grant', 'PKCE 검증에 실패했어요');
      }
      if (!usedCodes.consume(p.jti, p.exp)) return oauthError(c, 400, 'invalid_grant', '이미 사용한 코드예요');
      console.log('[oauth] 토큰 발급');
      return c.json(issueTokens(client.clientId, p.sc, p.mode));
    }

    if (form.grant_type === 'refresh_token') {
      const p = signer.verify<RefreshPayload>('refresh', form.refresh_token ?? '');
      if (!p || p.aud !== resource || p.cid !== client.clientId || (form.scope !== undefined && form.scope !== p.sc))
        return oauthError(c, 400, 'invalid_grant', 'refresh 토큰이 유효하지 않아요');
      // 회전: 한 번 쓴 refresh 토큰은 다시 못 써요
      if (!rotatedRefresh.consume(p.jti, p.exp))
        return oauthError(c, 400, 'invalid_grant', '이미 사용한 refresh 토큰이에요');
      return c.json(issueTokens(client.clientId, p.sc, p.mode));
    }

    return oauthError(c, 400, 'unsupported_grant_type', 'authorization_code 또는 refresh_token만 지원해요');
  });

  function issueTokens(clientId: string, scope: string, mode: AccessMode) {
    const now = nowSeconds();
    const access = signer.sign('access', {
      cid: clientId,
      sc: scope,
      mode,
      aud: resource,
      exp: now + config.ACCESS_TOKEN_TTL_SEC,
    } satisfies AccessPayload);
    const refresh = signer.sign('refresh', {
      aud: resource,
      cid: clientId,
      sc: scope,
      mode,
      jti: randomId(),
      exp: now + config.REFRESH_TOKEN_TTL_SEC,
    } satisfies RefreshPayload);
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: config.ACCESS_TOKEN_TTL_SEC,
      refresh_token: refresh,
      scope,
    };
  }

  /** /mcp 요청의 Bearer 토큰 검증 */
  function verifyAccessToken(token: string): AccessPayload | null {
    const p = signer.verify<AccessPayload>('access', token);
    if (!p || p.aud !== resource || ![SCOPE, 'mail.read'].includes(p.sc)) return null;
    const mode =
      p.sc === 'mail.read' || !p.mode || p.mode === 'readonly' || config.MAIL_ACCESS_MODE === 'readonly'
        ? 'readonly'
        : p.mode === 'full' && config.MAIL_ACCESS_MODE === 'full'
          ? 'full'
          : 'organize';
    return { ...p, mode };
  }

  /** 토큰이 왜 거부됐는지 로그용으로 설명해요 (토큰 값은 남기지 않아요) */
  function explainToken(token: string): string {
    const p = signer.verify<AccessPayload>('access', token);
    if (!p) return '서명이 맞지 않거나 만료됨 (AUTH_SECRET이 바뀌었으면 다시 연결해야 해요)';
    if (p.aud !== resource) return `대상 주소가 달라요 (토큰 ${p.aud}, 서버 ${resource})`;
    return '정상';
  }

  const wwwAuthenticate = (error?: string) =>
    `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource", scope="${SCOPE}"` +
    (error ? `, error="${error}"` : '');

  return { app, verifyAccessToken, explainToken, wwwAuthenticate, resource };
}

function oauthError(c: Context, status: 400 | 401, error: string, description: string) {
  console.error(`[oauth] ${c.req.path} ${error}`);
  c.header('Cache-Control', 'no-store');
  return c.json({ error, error_description: description }, status);
}

function clientIp(c: Context): string {
  // Only Fly's edge header is trusted on Fly. Other deployments share a conservative bucket.
  return (process.env.FLY_APP_NAME && c.req.header('fly-client-ip')) || 'unknown';
}

/**
 * redirect_uri를 CSP form-action 출처로 바꿔요.
 * http(s)는 출처(https://claude.ai), 앱 스킴(cursor://…)은 스킴(cursor:)만 써요.
 * 헤더에 들어가니 안전한 글자로만 된 값이 아니면 넣지 않아요.
 */
export function formActionSource(uri: string): string | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  const source = url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : url.protocol;
  return /^[a-z][a-z0-9+.-]*:(\/\/[a-z0-9.\-[\]:]+)?$/i.test(source) ? source : undefined;
}
