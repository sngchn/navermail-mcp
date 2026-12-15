import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { accessMode } from '../config.js';
import { checkInbox } from './inbox.js';
import { isValidEmail, normalizeEmail, normalizeAppPassword, parseEnv, updateEnv } from './envfile.js';
import { appConfig, appFile, localFile, savePrivate } from './personal.js';
import { ask, askSecret, bold, choose, closePrompt, confirm, green, InputEndedError, red, say } from './prompt.js';

type LocalApp = 'claude' | 'cursor' | 'manual';
const launch = { command: process.execPath, args: [fileURLToPath(new URL('../stdio.js', import.meta.url)), '--personal'] };

async function register(app: LocalApp) {
  const file = app === 'manual' ? undefined : appFile(app);
  if (file) {
    try {
      const change = appConfig(file, launch);
      say('앱 설정 파일 ' + file);
      if (
        await confirm(
          change.replacing ? '기존 naver-mail 연결을 이 설정으로 바꿀까요?' : '앱에 naver-mail을 등록할까요?',
          !change.replacing,
        )
      ) {
        const backup = change.save();
        if (backup) say('기존 설정 백업 ' + backup);
        say(green('등록했습니다. 앱을 완전히 종료한 뒤 다시 여세요.'));
        return;
      }
    } catch (err) {
      if (err instanceof InputEndedError) throw err;
      say('기존 앱 설정을 자동으로 수정할 수 없습니다. 아래 항목만 수동으로 추가하세요.');
    }
  }
  say('앱의 MCP 설정에서 기존 mcpServers 안에 naver-mail 항목만 추가하세요.');
  say(JSON.stringify({ mcpServers: { 'naver-mail': launch } }, null, 2));
  say('Claude Code를 사용한다면 터미널에서 이 명령을 실행하세요.');
  say('claude mcp add --scope user naver-mail -- "' + launch.command + '" "' + launch.args[0] + '" --personal');
}

async function first(email: string, pass: string) {
  const result = await checkInbox(email, pass);
  if (!result.ok) {
    say(red(result.message));
    return false;
  }
  say(green('네이버 로그인 성공 · 받은메일함 ' + result.count + '통'));
  say(result.title ? '최근 메일 한 통  ' + result.title : '받은메일함이 비어 있습니다. AI 앱에서 다른 폴더를 확인하세요.');
  return true;
}

async function quick() {
  const previous = existsSync(localFile) ? readFileSync(localFile, 'utf8') : '';
  const saved = parseEnv(previous);
  const oldEmail = saved.get('NAVER_EMAIL');
  const oldPass = saved.get('NAVER_APP_PASSWORD');
  if (process.argv[3] === 'check') {
    if (!oldEmail || !oldPass) {
      say('저장된 계정이 없습니다. 먼저 설치 명령을 실행하세요.');
      process.exitCode = 1;
      return;
    }
    if (!(await first(oldEmail, oldPass))) process.exitCode = 1;
    return;
  }
  say(bold('네이버 메일 연결'));
  const app = await choose(
    '어디에서 사용할까요?',
    [
      ['claude', 'Claude Desktop'],
      ['cursor', 'Cursor'],
      ['manual', 'Claude Code 또는 다른 로컬 앱'],
      ['remote', '웹·모바일용 원격 서버 (Fly.io)'],
    ],
    'claude',
  );
  if (app === 'remote') {
    process.argv[3] = 'remote';
    await import('./index.js');
    return;
  }
  say('네이버 메일 설정에서 IMAP/SMTP 사용을 켜고 2단계 인증 관리에서 앱 비밀번호를 발급하세요.');
  say('https://help.naver.com/notice/noticeView.help?lang=ko&noticeNo=22533&serviceNo=30029');
  say('로그인 후 이 터미널에 최근 메일 제목 한 건을 표시합니다. 읽음 상태는 바뀌지 않습니다.');
  say('성공하면 인증 정보를 ' + localFile + '에 저장합니다. 이후 조회한 메일은 선택한 AI 앱에 전달됩니다.');
  let email = oldEmail;
  for (;;) {
    email = normalizeEmail(await ask('네이버 아이디 또는 메일 주소', email));
    if (!isValidEmail(email)) {
      say('주소를 다시 확인하세요.');
      continue;
    }
    const existing = oldEmail === email ? oldPass : undefined;
    const pass =
      normalizeAppPassword(
        await askSecret('애플리케이션 비밀번호', existing ? '기존 값 사용' : '네이버 로그인 비밀번호는 사용하지 마세요'),
      ) || existing;
    if (!pass) {
      say('애플리케이션 비밀번호를 입력하세요.');
      continue;
    }
    say('받은메일함을 확인하고 있습니다…');
    if (!(await first(email, pass))) {
      if (await confirm('다시 입력할까요?')) continue;
      say('저장된 설정은 변경하지 않았습니다.');
      process.exitCode = 1;
      return;
    }
    const prior = accessMode.safeParse(saved.get('MAIL_ACCESS_MODE'));
    const mode = await choose(
      'AI 앱에 허용할 권한을 선택하세요.',
      [
        ['readonly', '읽기 전용 (추천)'],
        ['organize', '표시 변경 및 일반 폴더 이동 포함'],
        ['full', '휴지통 이동까지 허용'],
      ],
      email === oldEmail && prior.success ? prior.data : 'readonly',
    );
    if (
      oldEmail &&
      (oldEmail !== email || mode !== prior.data) &&
      !(await confirm('이 컴퓨터에서 연결한 모든 로컬 앱에 새 계정과 권한을 적용할까요?', false))
    )
      return;
    savePrivate(localFile, updateEnv(previous, { NAVER_EMAIL: email, NAVER_APP_PASSWORD: pass, MAIL_ACCESS_MODE: mode }));
    break;
  }
  await register(app);
  say(bold('AI 앱에서 “네이버 받은메일함에서 최근 메일 한 통을 요약해 줘”라고 요청하세요.'));
}

try {
  await quick();
} catch (err) {
  if (!(err instanceof InputEndedError)) throw err;
  say('입력이 끝나 설치를 중단했습니다.');
  process.exitCode = 1;
} finally {
  closePrompt();
}
