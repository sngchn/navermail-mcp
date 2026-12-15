/**
 * redirect URI 정책.
 * 인가 코드는 연결 비밀번호를 아는 사람만 발급받을 수 있어서, 낯선 redirect URI 자체가
 * 바로 위험하진 않아요. 다만 피싱 링크로 비밀번호를 입력하게 만드는 걸 막기 위해
 * 신뢰 목록 밖의 주소는 연결 화면에 크게 경고하고, STRICT 모드에선 거부해요.
 */
export const DEFAULT_TRUSTED_REDIRECTS = [
  // Claude (claude.ai 웹·데스크톱·모바일·Cowork)
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  // ChatGPT 커넥터
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://chatgpt.com/aip/*',
];

export type RedirectTrust = 'trusted' | 'untrusted' | 'invalid';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function classifyRedirect(uri: string, extraTrusted: string[] = []): RedirectTrust {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return 'invalid';
  }
  if (url.hash) return 'invalid';
  if (url.username || url.password) return 'invalid';

  // 로컬 앱(Claude Code, Cursor 등)의 루프백 redirect: 포트 무관하게 허용 (RFC 8252)
  if (url.protocol === 'http:') {
    return LOOPBACK_HOSTS.has(url.hostname) ? 'trusted' : 'invalid';
  }
  if (url.protocol !== 'https:') {
    // 데스크톱 앱의 커스텀 스킴(cursor:// 등)은 허용하되 신뢰 목록 밖으로 취급
    return /^[a-z][a-z0-9+.-]*:$/i.test(url.protocol) &&
      !['javascript:', 'data:', 'file:', 'vbscript:'].includes(url.protocol)
      ? 'untrusted'
      : 'invalid';
  }

  const normalized = url.toString();
  for (const pattern of [...DEFAULT_TRUSTED_REDIRECTS, ...extraTrusted]) {
    if (pattern.endsWith('*') ? normalized.startsWith(pattern.slice(0, -1)) : normalized === pattern) {
      return 'trusted';
    }
  }
  return 'untrusted';
}

/** 클라이언트가 등록한 redirect URI 목록에 요청한 URI가 있는지 (루프백은 포트 무시) */
export function redirectMatches(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  let req: URL;
  try {
    req = new URL(requested);
  } catch {
    return false;
  }
  if (req.protocol !== 'http:' || !LOOPBACK_HOSTS.has(req.hostname)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return (
        u.protocol === 'http:' &&
        u.hostname === req.hostname &&
        u.pathname === req.pathname &&
        u.search === req.search &&
        !u.username &&
        !u.password &&
        !u.hash
      );
    } catch {
      return false;
    }
  });
}
