import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { claudeConfigFile } from './personal.js';

/** AI 앱이 MCP 서버를 실행할 때 쓰는 명령 */
export interface Launch {
  command: string;
  args: string[];
}

/** 이 컴퓨터에서 찾은 AI 앱(MCP 클라이언트) */
export interface FoundApps {
  /** Claude Desktop 설정 파일 경로. 앱이 설치돼 있을 때만 */
  claudeDesktop?: string;
  /** Claude Code(`claude` 명령) */
  claudeCode: boolean;
  /** ChatGPT 데스크톱 또는 Codex. 둘은 MCP 설정(~/.codex)을 같이 써요 */
  codex: boolean;
}

export interface DetectOptions {
  platform?: NodeJS.Platform;
  appData?: string;
  localAppData?: string;
  home?: string;
  /** 폴더 안 이름 목록. 없거나 못 읽으면 [] */
  list?: (dir: string) => string[];
  exists?: (path: string) => boolean;
  /** 명령이 실행되는지 확인 (예: claude --version) */
  runs?: (command: string) => boolean;
}

/** Windows cmd.exe용 따옴표. 경로에는 " 가 들어갈 수 없어요 */
const winQuote = (s: string) => (/^[\w.:\\/=+-]+$/.test(s) ? s : `"${s}"`);

/**
 * 외부 명령 실행.
 * Windows에서 npm으로 설치한 claude·codex는 .cmd 파일이라 셸 없이 실행하면 Node 22+가 막아요.
 * 그래서 Windows에서만 cmd.exe로 실행하고, 인자는 직접 따옴표로 감싸요.
 */
export function windowsCommand(command: string, args: string[]) {
  return [command, ...args].map(winQuote).join(' ');
}

export function runCommand(command: string, args: string[], timeout = 15_000, platform = process.platform): SpawnSyncReturns<Buffer> {
  return platform === 'win32'
    ? spawnSync(windowsCommand(command, args), { stdio: 'ignore', timeout, shell: true, windowsHide: true })
    : spawnSync(command, args, { stdio: 'ignore', timeout });
}

const commandRuns = (command: string) => runCommand(command, ['--version'], 10_000).status === 0;

const listDir = (dir: string) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * Windows Claude Desktop 설정 폴더 후보 (앞에 있을수록 우선).
 * Microsoft Store(MSIX) 버전은 빌드마다 설정 위치가 달라요.
 * 1. 최신 MSIX: %LOCALAPPDATA%\Claude-Data\claude_<패키지>\
 * 2. 예전 MSIX: %LOCALAPPDATA%\Packages\Claude_<패키지>\LocalCache\Roaming\Claude\
 *    (데이터를 옮긴 뒤에는 .user-data-left.* 표시 파일만 남아요)
 * 3. 일반 설치: %APPDATA%\Claude\
 */
export function windowsClaudeDirs(appData: string | undefined, localAppData: string | undefined, list = listDir): string[] {
  const dirs: string[] = [];
  if (localAppData) {
    const data = join(localAppData, 'Claude-Data');
    for (const name of list(data)) if (/^claude_/i.test(name)) dirs.push(join(data, name));
    const packages = join(localAppData, 'Packages');
    for (const name of list(packages)) {
      if (!/^claude_/i.test(name)) continue;
      const roaming = join(packages, name, 'LocalCache', 'Roaming', 'Claude');
      const files = list(roaming);
      if (files.length && !files.some((f) => f.startsWith('.user-data-left'))) dirs.push(roaming);
    }
  }
  if (appData) dirs.push(join(appData, 'Claude'));
  return dirs;
}

export function detectApps({
  platform = process.platform,
  appData = process.env.APPDATA,
  localAppData = process.env.LOCALAPPDATA,
  home = homedir(),
  exists = existsSync,
  list = listDir,
  runs = commandRuns,
}: DetectOptions = {}): FoundApps {
  // Claude Desktop은 처음 실행할 때 설정 폴더를 만들어요. 설정 파일은 아직 없을 수 있어요
  const desktopDirs =
    platform === 'win32'
      ? windowsClaudeDirs(appData, localAppData, list)
      : [claudeConfigFile(platform, appData, home)].filter((f): f is string => !!f).map(dirname);
  const desktopDir = desktopDirs.find(exists);
  const claudeDesktop = desktopDir ? join(desktopDir, 'claude_desktop_config.json') : undefined;
  return {
    claudeDesktop,
    claudeCode: runs('claude'),
    codex: exists(join(home, '.codex')) || runs('codex'),
  };
}

const quote = (s: string) => (/^[\w./:@=+-]+$/.test(s) ? s : JSON.stringify(s));

/** Claude Code에 사용자 범위로 등록하는 인자 (`claude ...`) */
export const claudeCodeAddArgs = (launch: Launch) => ['mcp', 'add', '--scope', 'user', 'naver-mail', '--', launch.command, ...launch.args];

/** 화면에 보여 줄 명령 한 줄 */
export const commandLine = (command: string, args: string[]) => [command, ...args].map(quote).join(' ');

/** ChatGPT 데스크톱·Codex에 등록하는 명령 (`codex ...`) */
export const codexAddArgs = (launch: Launch) => ['mcp', 'add', 'naver-mail', '--', launch.command, ...launch.args];
