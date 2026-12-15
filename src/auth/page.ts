const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export interface ConsentPageOptions {
  fatal?: string;
  error?: string;
  clientName?: string;
  redirectUri?: string;
  trusted?: boolean;
  hidden?: Record<string, string>;
}

/** 연결 승인 화면. 외부 리소스 없이 인라인 CSS만 사용해요 */
export function renderConsentPage(o: ConsentPageOptions): string {
  const body = o.fatal
    ? `<h1>연결할 수 없어요</h1><p class="err">${esc(o.fatal)}</p>`
    : consentForm(o);
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>네이버 메일 MCP 연결</title>
<style>
  :root { color-scheme: light dark; --fg:#111; --bg:#f6f7f9; --card:#fff; --muted:#666; --line:#e3e5e8; --accent:#03c75a; }
  @media (prefers-color-scheme: dark) { :root { --fg:#eee; --bg:#111315; --card:#1b1e21; --muted:#9aa0a6; --line:#2c3035; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--fg);
         font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }
  main { width:min(420px, 92vw); background:var(--card); border:1px solid var(--line); border-radius:16px; padding:28px; }
  h1 { font-size:20px; margin:0 0 8px; }
  p { margin:0 0 14px; color:var(--muted); }
  .target { padding:12px 14px; border:1px solid var(--line); border-radius:10px; margin-bottom:16px; word-break:break-all; }
  .target b { display:block; color:var(--fg); font-size:16px; }
  .warn { background:#fff4e5; color:#8a4b00; border-radius:10px; padding:12px 14px; margin-bottom:16px; }
  @media (prefers-color-scheme: dark) { .warn { background:#3a2a10; color:#ffcf8a; } }
  .err { color:#d93025; }
  label { display:block; font-weight:600; margin-bottom:6px; }
  input[type=password] { width:100%; padding:11px 12px; border:1px solid var(--line); border-radius:10px; font-size:15px; background:transparent; color:inherit; }
  .row { display:flex; gap:8px; margin-top:16px; }
  button { flex:1; padding:11px; border-radius:10px; border:1px solid var(--line); font-size:15px; cursor:pointer; background:transparent; color:inherit; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:600; }
</style></head>
<body><main>${body}</main></body></html>`;
}

function consentForm(o: ConsentPageOptions): string {
  const host = (() => {
    try {
      return new URL(o.redirectUri ?? '').host || o.redirectUri || '';
    } catch {
      return o.redirectUri ?? '';
    }
  })();
  const hidden = Object.entries(o.hidden ?? {})
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join('');
  return `
  <h1>네이버 메일 연결 승인</h1>
  <p>아래 앱이 이 서버를 통해 메일함을 검색·읽기·정리할 수 있게 돼요.</p>
  <div class="target"><b>${esc(o.clientName ?? '이름 없는 앱')}</b>승인 후 이동할 주소: ${esc(host)}</div>
  ${o.trusted ? '' : `<div class="warn"><b>처음 보는 주소예요.</b> 직접 연결을 시작한 게 아니라면 비밀번호를 넣지 마세요.</div>`}
  ${o.error ? `<p class="err">${esc(o.error)}</p>` : ''}
  <form method="post" action="/authorize" autocomplete="off">
    ${hidden}
    <label for="pw">주인 비밀번호</label>
    <input id="pw" name="password" type="password" required autofocus>
    <div class="row">
      <button type="submit" name="action" value="deny" formnovalidate>거부</button>
      <button type="submit" name="action" value="approve" class="primary">승인</button>
    </div>
  </form>`;
}
