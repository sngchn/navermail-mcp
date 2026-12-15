const esc = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export interface ConsentPageOptions {
  mode?: 'readonly' | 'organize' | 'full';
  fatal?: string;
  /** fatal일 때 다음에 할 일 */
  hint?: string;
  error?: string;
  clientName?: string;
  redirectUri?: string;
  trusted?: boolean;
  hidden?: Record<string, string>;
}

/** 연결 승인 화면. 외부 리소스 없이 인라인 CSS만 사용해요 */
export function renderConsentPage(o: ConsentPageOptions): string {
  const body = o.fatal
    ? `<h1>연결할 수 없어요</h1><p class="err">${esc(o.fatal)}</p>${o.hint ? `<p>${esc(o.hint)}</p>` : ''}`
    : consentForm(o);
  return renderPage('네이버 메일 MCP 연결', body);
}

/** 서버 주소(/)를 브라우저로 열었을 때: 동작 중인지와 커넥터에 넣을 주소를 알려줘요 */
export function renderHomePage(mcpUrl: string): string {
  return renderPage(
    '네이버 메일 MCP',
    `
  <h1>네이버 메일 MCP 서버가 동작 중이에요</h1>
  <p>Claude나 ChatGPT에 커스텀 커넥터를 추가할 때 아래 주소를 넣어 주세요. 끝의 <b>/mcp</b>까지 넣어야 해요.</p>
  <div class="target"><b>${esc(mcpUrl)}</b></div>
  <p>연결 화면이 뜨면 <b>npm run setup</b>에서 정한 연결 비밀번호를 넣어요.</p>`,
  );
}

function renderPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; --fg:#111; --bg:#f6f7f9; --card:#fff; --muted:#666; --line:#e3e5e8; --accent:#03c75a; }
  @media (prefers-color-scheme: dark) { :root { --fg:#eee; --bg:#111315; --card:#1b1e21; --muted:#9aa0a6; --line:#2c3035; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--fg);
         font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }
  main { width:min(420px, 92vw); background:var(--card); border:1px solid var(--line); border-radius:16px; padding:28px; }
  h1 { font-size:20px; margin:0 0 8px; }
  p { margin:0 0 14px; color:var(--muted); }
  p b { color:var(--fg); }
  .target { padding:12px 14px; border:1px solid var(--line); border-radius:10px; margin-bottom:16px; word-break:break-all; }
  .target b { display:block; color:var(--fg); font-size:16px; }
  .warn { background:#fff4e5; color:#8a4b00; border-radius:10px; padding:12px 14px; margin-bottom:16px; }
  @media (prefers-color-scheme: dark) { .warn { background:#3a2a10; color:#ffcf8a; } }
  .err { color:#d93025; }
  label { display:block; font-weight:600; margin-bottom:6px; }
  .help { font-size:13px; margin:6px 0 0; }
  input[type=password] { width:100%; padding:11px 12px; border:1px solid var(--line); border-radius:10px; font-size:15px; background:transparent; color:inherit; }
  .row { display:flex; flex-direction:row-reverse; gap:8px; margin-top:16px; }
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
  <p>아래 앱에 허용할 권한은 <b>${o.mode === 'full' ? '조회, 표시 변경, 폴더 및 휴지통 이동' : o.mode === 'organize' ? '조회, 표시 변경, 일반 폴더 이동' : '읽기 전용'}</b>입니다. 조회한 메일 내용이 AI 앱에 전달됩니다.</p>
  <div class="target"><b>${esc(o.clientName ?? '이름 없는 앱')}</b>승인 후 이동할 주소: ${esc(host)}</div>
  ${o.trusted ? '' : `<div class="warn"><b>처음 보는 주소예요.</b> 직접 연결을 시작한 게 아니라면 비밀번호를 넣지 마세요.</div>`}
  ${o.error ? `<p class="err" role="alert">${esc(o.error)}</p>` : ''}
  <form method="post" action="/authorize" autocomplete="off">
    ${hidden}
    <label for="pw">연결 비밀번호</label>
    <input id="pw" name="password" type="password" required autofocus aria-describedby="pw-help">
    <p class="help" id="pw-help">npm run setup에서 정한 비밀번호(OWNER_PASSWORD)예요. 네이버 비밀번호가 아니에요.</p>
    <div class="row">
      <!-- Enter로 보내면 첫 번째 버튼이 눌려요. 승인을 먼저 두고 화면에서는 오른쪽에 보이게 해요 -->
      <button type="submit" name="action" value="approve" class="primary">승인</button>
      <button type="submit" name="action" value="deny" formnovalidate>거부</button>
    </div>
  </form>`;
}
