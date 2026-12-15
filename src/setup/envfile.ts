/**
 * 설정 안내(npm run setup)가 쓰는 순수 함수 모음.
 * 파일이나 터미널을 건드리지 않아서 테스트하기 쉬워요.
 */

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** .env 텍스트를 읽어 KEY → 값으로 돌려줘요. 주석과 빈 줄은 건너뛰어요 */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim();
    if (!KEY_RE.test(key)) continue;
    out.set(key, unquote(line.slice(eq + 1).trim()));
  }
  return out;
}

function unquote(v: string): string {
  const q = v[0];
  if ((q === '"' || q === "'" || q === '`') && v.length >= 2) {
    const end = v.indexOf(q, 1);
    if (end > 0) return v.slice(1, end);
  }
  // 따옴표 없는 값은 " #" 뒤를 주석으로 봐요 (Node의 .env 해석과 같게)
  const hash = v.indexOf('#');
  return (hash >= 0 ? v.slice(0, hash) : v).trim();
}

/** .env에 안전하게 쓸 수 있는 모양으로 바꿔요. 필요할 때만 따옴표를 붙여요 */
export function formatValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('값에 줄바꿈을 넣을 수 없어요');
  const needsQuote = value !== value.trim() || /[#"'`\s]/.test(value);
  if (!needsQuote) return value;
  for (const q of ['"', "'", '`']) {
    if (!value.includes(q)) return `${q}${value}${q}`;
  }
  throw new Error('값에 ", \', ` 세 가지 따옴표를 한꺼번에 쓸 수는 없어요');
}

/**
 * 기존 .env 텍스트의 주석과 순서를 그대로 두고 값만 바꿔요.
 * - 이미 있는 KEY= 줄은 그 자리에서 바꿔요
 * - "# KEY=" 처럼 주석 처리된 예시 줄이 있으면 주석을 풀어 그 자리에 넣어요
 * - 둘 다 없으면 맨 끝에 붙여요
 * 값이 undefined인 키는 건드리지 않아요.
 */
export function updateEnv(text: string, values: Record<string, string | undefined>): string {
  const lines = text === '' ? [] : text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (!KEY_RE.test(key)) throw new Error(`올바르지 않은 키 이름이에요: ${key}`);
    const entry = `${key}=${formatValue(value)}`;
    const active = new RegExp(`^\\s*(export\\s+)?${key}\\s*=`);
    const commented = new RegExp(`^\\s*#\\s*${key}\\s*=`);

    let idx = lines.findIndex((l) => active.test(l));
    if (idx < 0) idx = lines.findIndex((l) => commented.test(l));
    if (idx >= 0) lines[idx] = entry;
    else lines.push(entry);
  }
  return `${lines.join('\n')}\n`;
}

/** "abc"만 넣으면 abc@naver.com으로 채워요 */
export function normalizeEmail(input: string): string {
  const v = input.trim();
  if (!v) return v;
  return v.includes('@') ? v.toLowerCase() : `${v.toLowerCase()}@naver.com`;
}

export function isValidEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/** 애플리케이션 비밀번호는 화면에 띄어 쓴 채로 복사되기도 해서 공백을 지워요 */
export function normalizeAppPassword(input: string): string {
  return input.replace(/\s+/g, '');
}

export const FLY_PLACEHOLDER_APP = 'my-naver-mail-mcp';

/** Fly 앱 이름 규칙: 소문자, 숫자, 하이픈, 2~63자 */
export function isValidFlyAppName(name: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name) && name.length >= 2;
}

/** fly.toml에서 app 이름을 읽어요 */
export function readFlyAppName(toml: string): string | undefined {
  return /^\s*app\s*=\s*["']([^"']+)["']/m.exec(toml)?.[1];
}

/** 메일 주소 아이디로 앱 이름 후보를 만들어요. 예: my.id@naver.com → my-id-naver-mail */
export function suggestAppName(email: string): string {
  const id = (email.split('@')[0] ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return id ? `${id}-naver-mail` : 'naver-mail-mcp';
}

/** fly apps list 결과에서 이 서버로 보이는 앱 하나를 골라요. 애매하면 고르지 않아요 */
export function pickExistingApp(names: string[]): string | undefined {
  const candidates = names.filter((n) => /naver|mail/.test(n));
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** flyctl --json 출력에서 이름 목록을 뽑아요 (Name/name 둘 다 대응) */
export function namesFromFlyJson(json: string): string[] {
  try {
    const data: unknown = JSON.parse(json);
    if (!Array.isArray(data)) return [];
    return data
      .map((x) => (x && typeof x === 'object' ? ((x as Record<string, unknown>).Name ?? (x as Record<string, unknown>).name) : undefined))
      .filter((n): n is string => typeof n === 'string');
  } catch {
    return [];
  }
}

export function checkOwnerPassword(pw: string, appPassword?: string): string | null {
  if (pw.length < 10) return '10자 이상으로 정해 주세요';
  if (appPassword && pw === appPassword) return '네이버 애플리케이션 비밀번호와 다르게 정해 주세요';
  return null;
}

/** 요약 화면용: 앞 2글자만 보여주고 나머지는 가려요 */
export function mask(v: string | undefined): string {
  if (!v) return '(비어 있음)';
  if (v.length <= 4) return '****';
  return `${v.slice(0, 2)}${'*'.repeat(Math.min(v.length - 2, 10))} (${v.length}자)`;
}

/** fly secrets import에 넘길 내용. Fly는 값을 그대로 받으므로 따옴표를 붙이지 않아요 */
export function secretsPayload(values: Record<string, string | undefined>): string {
  return Object.entries(values)
    .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '')
    .map(([k, v]) => {
      if (/[\r\n]/.test(v)) throw new Error(`${k} 값에 줄바꿈을 넣을 수 없어요`);
      return `${k}=${v}`;
    })
    .join('\n')
    .concat('\n');
}
