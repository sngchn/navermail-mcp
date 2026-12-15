import { publicOrigin, accessMode } from '../config.js';
/**
 * 대화형 설정 안내: npm run setup
 * 질문에 답하면 .env를 대신 채우고, 원하면 Fly.io에 비밀값을 넣고 배포까지 해요.
 * 비밀번호는 화면에 보이지 않게 입력받고, 출력에는 가려서만 보여줘요.
 *
 * npm run deploy 는 --deploy 로 이 파일을 실행해 저장된 설정으로 다시 배포만 해요.
 */
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImapFlow } from 'imapflow';
import {
  FLY_PLACEHOLDER_APP,
  checkOwnerPassword,
  isValidEmail,
  isValidFlyAppName,
  mask,
  namesFromFlyJson,
  normalizeAppPassword,
  normalizeEmail,
  parseEnv,
  readFlyAppName,
  secretsPayload,
  updateEnv,
} from './envfile.js';
import {
  InputEndedError,
  ask,
  askSecret,
  bold,
  choose,
  closePrompt,
  confirm,
  cyan,
  dim,
  green,
  red,
  say,
  yellow,
} from './prompt.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ENV_PATH = join(ROOT, '.env');
const EXAMPLE_PATH = join(ROOT, '.env.example');
const FLY_TOML = join(ROOT, 'fly.toml');

/** 원격 서버에 비밀값으로 넣을 키 (PORT는 fly.toml에 있어요) */
const SECRET_KEYS = [
  'DISPLAY_TIMEZONE',
  'OAUTH_STATE_DIR',
  'MAIL_ACCESS_MODE',
  'ALLOWED_ORIGINS',
  'ACCESS_TOKEN_TTL_SEC',
  'REFRESH_TOKEN_TTL_SEC',
  'NAVER_EMAIL',
  'NAVER_APP_PASSWORD',
  'PUBLIC_URL',
  'AUTH_SECRET',
  'OWNER_PASSWORD',
  'MCP_STATIC_TOKEN',
  'TRASH_FOLDER',
  'STRICT_REDIRECTS',
  'EXTRA_REDIRECT_URIS',
  'IMAP_IDLE_CLOSE_MS',
] as const;

const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

function step(n: number, total: number, title: string) {
  say();
  say(bold(`[${n}/${total}] ${title}`));
}

// ── Fly CLI ─────────────────────────────────────────

type Fly = { bin: string };

function findFly(): Fly | null {
  for (const bin of ['fly', 'flyctl']) {
    const r = spawnSync(bin, ['version'], { encoding: 'utf8' });
    if (r.status === 0) return { bin };
  }
  return null;
}

function flyQuiet(fly: Fly, args: string[]) {
  return spawnSync(fly.bin, args, { encoding: 'utf8' });
}

function flyLoud(fly: Fly, args: string[], input?: string): boolean {
  say(dim(`$ ${fly.bin} ${args.join(' ')}`));
  const r = spawnSync(fly.bin, args, {
    stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'],
    input,
    encoding: 'utf8',
  });
  return r.status === 0;
}

const flyLoggedIn = (fly: Fly) => flyQuiet(fly, ['auth', 'whoami']).status === 0;
const flyAppExists = (fly: Fly, app: string) => flyQuiet(fly, ['status', '-a', app]).status === 0;
const flySecretNames = (fly: Fly, app: string) =>
  new Set(namesFromFlyJson(flyQuiet(fly, ['secrets', 'list', '-a', app, '--json']).stdout ?? ''));

// ── 네이버 로그인 확인 ─────────────────────────────

async function testNaverLogin(email: string, pass: string): Promise<string | null> {
  const client = new ImapFlow({
    host: 'imap.naver.com',
    port: 993,
    secure: true,
    auth: { user: email, pass },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.logout().catch(() => undefined);
    return null;
  } catch (err) {
    const e = err as { authenticationFailed?: boolean; code?: string };
    if (e.authenticationFailed) {
      return '로그인이 거절됐어요. 애플리케이션 비밀번호가 맞는지, 네이버 메일 환경설정에서 IMAP을 "사용함"으로 켰는지 확인해 주세요.';
    }
    if (e.code && ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET'].includes(e.code)) {
      return `네이버 메일 서버에 연결하지 못했어요 (${e.code}). 인터넷 연결을 확인해 주세요.`;
    }
    return '로그인을 확인하지 못했어요. 값은 저장해 두고 나중에 다시 확인해도 돼요.';
  } finally {
    client.close();
  }
}

// ── 저장 ───────────────────────────────────────────

function saveEnv(values: Record<string, string | undefined>) {
  const base = existsSync(ENV_PATH) ? read(ENV_PATH) : read(EXAMPLE_PATH);
  writeFileSync(ENV_PATH, updateEnv(base, values), { mode: 0o600 });
  try {
    chmodSync(ENV_PATH, 0o600);
  } catch {
    // Windows 등 권한 변경이 안 되는 곳은 넘어가요
  }
  say(green(`✓ ${ENV_PATH} 에 저장했어요 (.env는 git에서 제외돼요)`));
}

async function waitHealthy(url: string): Promise<boolean> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(8_000) });
      if (res.ok) return true;
    } catch {
      // 아직 켜지는 중
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return false;
}

/** redeploy: npm run deploy로 다시 배포한 경우. 비밀번호를 방금 정한 게 아니라서 문구가 달라요 */
function printConnectorGuide(url: string, { redeploy = false } = {}) {
  say();
  if (redeploy) {
    say(dim('이미 연결해 둔 커넥터는 다시 연결하지 않아도 그대로 써요.'));
    say(bold('아직 Claude에 연결하지 않았다면'));
  } else {
    say(bold('이제 Claude에 연결해요'));
  }
  say(`  1. Claude → 설정 → 커넥터 → ${bold('커스텀 커넥터 추가')}`);
  say(`  2. 주소: ${cyan(`${url}/mcp`)}`);
  say(
    `  3. 연결 화면이 뜨면 ${redeploy ? 'npm run setup에서' : '방금'} 정한 ${bold('연결 비밀번호(OWNER_PASSWORD)')}를 넣어요`,
  );
  say(dim('  ChatGPT도 같은 주소로 커넥터를 추가하면 돼요.'));
  say(dim(`  승인 후에도 연결이 안 되면: ${url} 을 브라우저로 열어 서버 상태를 보고, fly logs 로 로그를 확인해 주세요.`));
}

async function deploy(fly: Fly, app: string, url: string | undefined): Promise<boolean> {
  say();
  if (!flyLoud(fly, ['deploy', '-a', app])) {
    say(red('✗ 배포가 실패했어요. 위 로그를 확인한 뒤 npm run deploy 로 다시 해 볼 수 있어요.'));
    say(dim(`  로그 보기: ${fly.bin} logs -a ${app}`));
    return false;
  }
  if (!url) return true;
  say(dim('서버가 켜지는지 확인하는 중...'));
  if (await waitHealthy(url)) {
    say(green(`✓ ${url}/healthz 응답 정상`));
    return true;
  }
  say(
    yellow(
      `! 서버가 아직 응답하지 않아요. 잠시 뒤 ${url}/healthz 를 열어 보거나 ${fly.bin} logs -a ${app} 로 로그를 확인해 주세요.`,
    ),
  );
  return false;
}

// ── 다시 배포만 ────────────────────────────────────

async function deployOnly() {
  const env = parseEnv(read(ENV_PATH));
  const tomlApp = readFlyAppName(read(FLY_TOML));
  const app = env.get('FLY_APP') ?? (tomlApp !== FLY_PLACEHOLDER_APP ? tomlApp : undefined);
  if (!app) {
    say(yellow('배포할 앱 이름을 모르겠어요. 먼저 npm run setup 을 실행해 주세요.'));
    process.exitCode = 1;
    return;
  }
  const fly = findFly();
  if (!fly) {
    say(red('fly 명령을 찾지 못했어요. Fly CLI를 설치해 주세요: https://fly.io/docs/flyctl/install/'));
    process.exitCode = 1;
    return;
  }
  say(bold(`${app} 앱을 다시 배포해요`));
  const url = env.get('PUBLIC_URL') || `https://${app}.fly.dev`;
  if (!(await deploy(fly, app, url))) {
    process.exitCode = 1;
    return;
  }
  printConnectorGuide(url, { redeploy: true });
}

// ── 설정 안내 ──────────────────────────────────────

async function setup() {
  const existing = parseEnv(read(ENV_PATH));
  // .env.example의 예시 값은 없는 값으로 봐요
  const placeholders = new Set(['your_id@naver.com', `https://${FLY_PLACEHOLDER_APP}.fly.dev`]);
  const get = (k: string) => {
    const v = existing.get(k);
    return v && !placeholders.has(v) ? v : undefined;
  };

  say();
  say(bold('네이버 메일 MCP 설정 안내'));
  say(dim('질문에 답하면 .env를 대신 채워 드려요. 괄호 [ ] 안의 값은 Enter만 눌러도 그대로 써요.'));
  say(dim('언제든 Ctrl+C로 멈출 수 있어요.'));
  if (existsSync(ENV_PATH)) say(dim(`기존 .env를 찾았어요. 지금 값이 기본값으로 나와요.`));

  // 1. 어디서 쓸지
  step(1, 4, '어디서 쓸지 고르기');
  const mode = await choose(
    '어디에서 쓸 건가요?',
    [
      ['remote', '원격 서버(Fly.io)에 올려서 Claude 웹·모바일, ChatGPT에서 쓰기'],
      ['local', '내 컴퓨터에서만 쓰기 (Claude Desktop, Claude Code, Cursor)'],
    ],
    get('PUBLIC_URL') ? 'remote' : 'local',
  );

  say(dim('조회한 메일은 AI 앱으로 전달됩니다. 원격은 Fly에 인증 정보를 저장하며 비용이 발생할 수 있어요.'));
  const savedAccess = accessMode.safeParse(get('MAIL_ACCESS_MODE'));
  const permission = await choose(
    '메일 접근 권한',
    [
      ['readonly', '읽기 전용 (추천)'],
      ['organize', '읽기, 표시 변경 및 일반 폴더 이동'],
      ['full', '휴지통 이동까지 허용'],
    ],
    savedAccess.success ? savedAccess.data : 'readonly',
  );
  // 원격이면 Fly 상태를 미리 봐 둬요 (이미 있는 비밀값은 Enter로 유지할 수 있게)
  const fly = mode === 'remote' ? findFly() : null;
  const loggedIn = fly ? flyLoggedIn(fly) : false;

  // 2. 네이버 메일
  step(2, 4, '네이버 메일 연결');
  say(dim('  먼저 네이버에서 두 가지를 준비해요.'));
  say(dim('  • 네이버 메일 → 환경설정 → POP3/IMAP 설정 → IMAP/SMTP 사용: "사용함"'));
  say(dim('  • 네이버 내정보 → 보안설정 → 2단계 인증 → 애플리케이션 비밀번호 만들기'));
  say(dim('    (진짜 네이버 비밀번호 대신 이 비밀번호로 접속해요. 폐기할 때는 실행 중인 서버도 종료하세요)'));
  say();

  let email = '';
  for (;;) {
    email = normalizeEmail(await ask('네이버 메일 주소 (아이디만 써도 돼요)', get('NAVER_EMAIL')));
    if (isValidEmail(email)) break;
    say(yellow('  메일 주소 모양이 아니에요. 예: myid 또는 myid@naver.com'));
  }

  // 원격이면서 Fly에 앱이 이미 있으면, 저장된 비밀값 이름을 읽어 둬요
  let app = '';
  let flySecrets = new Set<string>();
  if (mode === 'remote') {
    const tomlApp = readFlyAppName(read(FLY_TOML));
    const suggested =
      get('FLY_APP') ??
      (tomlApp && tomlApp !== FLY_PLACEHOLDER_APP ? tomlApp : 'naver-mail-' + randomBytes(4).toString('hex'));
    do {
      app = (await ask('Fly 앱 이름 (소문자, 숫자, -)', suggested)).toLowerCase();
    } while (!isValidFlyAppName(app));
    if (fly && loggedIn && flyAppExists(fly, app)) flySecrets = flySecretNames(fly, app);
  }
  const changedEmail = !!get('NAVER_EMAIL') && email !== get('NAVER_EMAIL');
  const changedApp = mode === 'remote' && !!get('FLY_APP') && app !== get('FLY_APP');
  if (
    changedEmail &&
    mode === 'remote' &&
    !(await confirm('계정 변경 시 서명키를 교체하고 기존 OAuth 연결을 해제합니다. 계속할까요?', false))
  )
    return;
  if (changedApp && !(await confirm('대상 앱이 달라요. 현재 계정과 로컬 설정을 이 앱에 사용하시겠어요?', false))) return;
  const keepHint = (k: string) => (get(k) ? '지금 값 그대로' : flySecrets.has(k) ? 'Fly에 저장된 값 그대로' : undefined);

  let appPassword: string | undefined = get('NAVER_APP_PASSWORD');
  if (changedEmail) appPassword = undefined;
  for (;;) {
    const input = normalizeAppPassword(
      await askSecret('애플리케이션 비밀번호', changedEmail ? undefined : keepHint('NAVER_APP_PASSWORD')),
    );
    if (input) appPassword = input;
    else if (changedEmail || !keepHint('NAVER_APP_PASSWORD')) {
      say(yellow('  애플리케이션 비밀번호가 필요해요.'));
      continue;
    }
    if (!appPassword) break; // Fly에 있는 값을 그대로 쓰는 경우라 여기서는 확인할 수 없어요
    if (!(await confirm('지금 네이버에 로그인해서 맞는지 확인해 볼까요?', true))) break;
    say(dim('  확인하는 중...'));
    const problem = await testNaverLogin(email, appPassword);
    if (!problem) {
      say(green('  ✓ 로그인 성공'));
      break;
    }
    say(red(`  ✗ ${problem}`));
    if (!(await confirm('다시 입력할까요?', true))) break;
  }

  if (mode === 'local') {
    step(3, 4, '저장');
    saveEnv({
      MAIL_ACCESS_MODE: permission,
      NAVER_EMAIL: email,
      NAVER_APP_PASSWORD: appPassword,
      PUBLIC_URL: get('PUBLIC_URL') ?? '',
    });

    step(4, 4, '앱에 연결');
    const build = await confirm('지금 빌드할까요? (npm run build)', true);
    if (build) {
      const r = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
      if (r.status !== 0) {
        say(red('✗ 빌드가 실패했어요. 위 오류를 확인해 주세요.'));
        process.exitCode = 1;
        return;
      }
    }
    const stdioPath = join(ROOT, 'dist', 'stdio.js');
    say();
    if (!existsSync(stdioPath)) {
      say(yellow('npm run build 후 설정을 다시 실행하세요.'));
      return;
    }
    say(bold('Claude Code에서는 이 한 줄이면 돼요:'));
    say(cyan(`  claude mcp add naver-mail -- node "${stdioPath}"`));
    say();
    say(bold('Claude Desktop은 claude_desktop_config.json의 mcpServers에 넣어요:'));
    say(
      JSON.stringify({ 'naver-mail': { command: process.execPath, args: [stdioPath] } }, null, 2)
        .split('\n')
        .map((l) => `  ${l}`)
        .join('\n'),
    );
    say(dim('  메일 주소와 비밀번호는 .env에서 자동으로 읽어서 설정 파일에 따로 안 적어도 돼요.'));
    say(dim('  설정을 바꾼 뒤에는 앱을 완전히 껐다 켜 주세요.'));
    return;
  }

  // 3. 원격 서버
  step(3, 4, '원격 서버 설정');
  const defaultUrl = `https://${app}.fly.dev`;
  const savedUrl = changedApp ? undefined : get('PUBLIC_URL');
  let publicUrl = '';
  for (;;) {
    publicUrl = (
      await ask(
        '외부 접속 주소',
        savedUrl?.includes('.fly.dev') && !savedUrl.includes(`//${app}.`) ? defaultUrl : (savedUrl ?? defaultUrl),
      )
    )
      .trim()
      .replace(/\/+$/, '');
    if (publicOrigin(publicUrl)) break;
    say(yellow('  https:// 로 시작하는 주소여야 해요.'));
  }

  say();
  say(dim('  연결 비밀번호(OWNER_PASSWORD)는 Claude에 커넥터를 붙일 때 브라우저에서 한 번 넣는 비밀번호예요.'));
  say(dim('  남이 내 서버에 커넥터를 붙이지 못하게 막아 줘요. 10자 이상, 네이버 비밀번호와 다르게 정해 주세요.'));
  let ownerPassword: string | undefined = get('OWNER_PASSWORD');
  for (;;) {
    const first = await askSecret('연결 비밀번호', keepHint('OWNER_PASSWORD'));
    if (!first) {
      if (keepHint('OWNER_PASSWORD')) break;
      say(yellow('  연결 비밀번호가 필요해요.'));
      continue;
    }
    const problem = checkOwnerPassword(first, appPassword);
    if (problem) {
      say(yellow(`  ${problem}`));
      continue;
    }
    const again = await askSecret('한 번 더 입력');
    if (again !== first) {
      say(yellow('  두 번 입력한 값이 달라요. 다시 정해 주세요.'));
      continue;
    }
    ownerPassword = first;
    break;
  }

  // AUTH_SECRET: 이미 있으면 그대로 둬요. 바꾸면 연결된 커넥터를 다시 승인해야 해요
  let authSecret = changedApp || changedEmail ? undefined : get('AUTH_SECRET');
  if (changedEmail || changedApp || (!authSecret && !flySecrets.has('AUTH_SECRET'))) {
    authSecret = randomBytes(48).toString('base64');
    say(green('  ✓ 토큰 서명용 비밀값(AUTH_SECRET)을 새로 만들었어요'));
  }

  // 고정 토큰: Meta Muse처럼 OAuth 없이 요청 헤더로 붙는 앱용 (선택)
  let staticToken = get('MCP_STATIC_TOKEN');
  let newStaticToken = false;
  if ((changedEmail || changedApp) && (staticToken || flySecrets.has('MCP_STATIC_TOKEN'))) {
    staticToken = randomBytes(32).toString('base64url');
    newStaticToken = true;
    say(yellow('계정 또는 배포 대상이 바뀌어 API 키도 새로 만들었어요.'));
  }
  if (!staticToken && !flySecrets.has('MCP_STATIC_TOKEN')) {
    say();
    say(dim('  Meta Muse처럼 로그인 화면 없이 API 키(Bearer 헤더)로 붙는 앱도 쓸 수 있어요.'));
    if (await confirm('API 키도 하나 만들까요?', false)) {
      staticToken = randomBytes(32).toString('base64url');
      newStaticToken = true;
      say(green('  ✓ API 키(MCP_STATIC_TOKEN)를 만들었어요. 배포 후 터미널에서 표시 여부를 선택하세요'));
    }
  }

  // 4. 저장과 배포
  step(4, 4, '저장하고 배포하기');
  const toSave: Record<string, string | undefined> = {
    MAIL_ACCESS_MODE: permission,
    NAVER_EMAIL: email,
    NAVER_APP_PASSWORD: appPassword,
    PUBLIC_URL: publicUrl,
    AUTH_SECRET: authSecret,
    OWNER_PASSWORD: ownerPassword,
    MCP_STATIC_TOKEN: staticToken,
    FLY_APP: app,
  };
  saveEnv(toSave);

  say();
  say(`  메일 주소        ${email}`);
  say(`  앱 비밀번호      ${appPassword ? mask(appPassword) : dim('Fly에 저장된 값 유지')}`);
  say(`  접속 주소        ${publicUrl}`);
  say(`  연결 비밀번호    ${ownerPassword ? mask(ownerPassword) : dim('Fly에 저장된 값 유지')}`);
  say(`  서명 비밀값      ${authSecret ? mask(authSecret) : dim('Fly에 저장된 값 유지')}`);
  if (staticToken) say(`  API 키           ${mask(staticToken)}`);
  say(`  Fly 앱           ${app}`);

  if (!fly) {
    say();
    say(yellow('Fly CLI(fly 명령)를 찾지 못해서 배포는 여기까지예요.'));
    say(`  1. 설치: ${cyan('brew install flyctl')} ${dim('또는 https://fly.io/docs/flyctl/install/')}`);
    say(`  2. 로그인: ${cyan('fly auth login')}`);
    say(`  3. 다시 실행: ${cyan('npm run setup')} ${dim('(입력한 값은 저장돼 있어서 Enter만 누르면 돼요)')}`);
    return;
  }
  if (!loggedIn) {
    say();
    say(yellow('Fly에 로그인돼 있지 않아요.'));
    say(`  ${cyan('fly auth login')} 으로 로그인한 뒤 ${cyan('npm run setup')} 을 다시 실행해 주세요.`);
    say(dim('  입력한 값은 저장돼 있어서 Enter만 누르면 돼요.'));
    return;
  }

  say();
  if (!flyAppExists(fly, app)) {
    if (!(await confirm(`Fly에 ${app} 앱이 없어요. 새로 만들까요?`, true))) return;
    if (!flyLoud(fly, ['apps', 'create', app])) {
      say(red('✗ 앱을 만들지 못했어요. 이름이 이미 쓰이고 있다면 다른 이름으로 npm run setup 을 다시 실행해 주세요.'));
      return;
    }
  }

  const merged = parseEnv(read(ENV_PATH));
  say('적용 키 ' + SECRET_KEYS.filter((k) => merged.get(k)).join(', '));
  say('원격 유지 키 ' + SECRET_KEYS.filter((k) => !merged.get(k) && flySecrets.has(k)).join(', '));
  if (!(await confirm(app + '에 설정값을 넣고 배포할까요?', false))) {
    say(dim(`나중에 npm run setup으로 설정과 배포를 진행하세요.`));
    return;
  }

  const secrets: Record<string, string | undefined> = {};
  for (const k of SECRET_KEYS) secrets[k] = merged.get(k);
  if (!flyLoud(fly, ['secrets', 'import', '--stage', '-a', app], secretsPayload(secrets))) {
    say(red('✗ 설정값을 Fly에 넣지 못했어요. 위 메시지를 확인해 주세요.'));
    return;
  }
  say(green('✓ 설정값을 Fly에 넣었어요 (값은 화면에 나오지 않아요)'));

  if (await deploy(fly, app, publicUrl)) {
    printConnectorGuide(publicUrl);
    if (newStaticToken && staticToken) {
      say();
      say(bold('API 키로 붙는 앱 (Meta Muse 등)'));
      say(`  주소: ${cyan(`${publicUrl}/mcp`)}`);
      if (process.stdout.isTTY && (await confirm('이 터미널에 새 API 키를 표시할까요?', false)))
        say(`  헤더: ${cyan(`Authorization: Bearer ${staticToken}`)}`);
      say(dim('  이 키는 .env에도 저장돼 있어요. 채팅창이 아니라 앱의 비밀값 입력란에 넣어 주세요.'));
    }
  } else process.exitCode = 1;
  say();
  say(dim('코드를 업데이트한 뒤에는 git pull 후 npm run deploy 만 하면 돼요.'));
}

try {
  if (process.argv.includes('--deploy')) await deployOnly();
  else await setup();
} catch (err) {
  if (!(err instanceof InputEndedError)) throw err;
  say(yellow('\n입력이 끝나서 설정을 멈췄어요.'));
  process.exitCode = 1;
} finally {
  closePrompt();
}
