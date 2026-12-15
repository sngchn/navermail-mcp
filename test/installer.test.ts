import { it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, statSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appConfig, claudeConfigFile, savePrivate } from '../src/setup/personal.js';
import { checkInbox } from '../src/setup/inbox.js';
import { claudeCodeAddArgs, codexAddArgs, commandLine, detectApps, windowsClaudeDirs, windowsCommand } from '../src/setup/apps.js';
import { ImapFlow } from 'imapflow';

const fixture = () => mkdtempSync(join(tmpdir(), 'mail-setup-'));
const command = { command: 'node', args: ['/a b/stdio.js', '--personal'] };
afterEach(() => vi.restoreAllMocks());

it('기존 앱 설정을 백업하고 다른 서버와 환경 설정을 유지해요', () => {
  const dir = fixture();
  try {
    const file = join(dir, 'config.json');
    const original = { preferences: { enabled: true }, mcpServers: { other: { command: 'hello' } } };
    writeFileSync(file, JSON.stringify(original));
    const change = appConfig(file, command);
    expect(change.replacing).toBe(false);
    const backup = change.save()!;
    expect(JSON.parse(readFileSync(backup, 'utf8'))).toEqual(original);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      ...original,
      mcpServers: { ...original.mcpServers, 'naver-mail': command },
    });
    expect(appConfig(file, command).replacing).toBe(true);
    if (process.platform !== 'win32') for (const f of [file, backup]) expect(statSync(f).mode & 0o777).toBe(0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('손상되었거나 동시에 바뀐 앱 설정은 덮어쓰지 않아요', () => {
  const dir = fixture();
  try {
    const file = join(dir, 'config.json');
    const change = appConfig(file, command);
    for (const text of ['{', 'null', '{"mcpServers":[]}', '{"mcpServers":null}']) {
      savePrivate(file, text);
      expect(() => change.save()).toThrow();
      expect(() => appConfig(file, command)).toThrow();
      expect(readFileSync(file, 'utf8')).toBe(text);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('지원하는 앱의 사용자 설정 파일만 선택해요', () => {
  expect(claudeConfigFile('darwin')).toMatch(/claude_desktop_config.json$/);
  expect(claudeConfigFile('linux')).toBeUndefined();
  expect(claudeConfigFile('win32', 'AppData')).toBe(join('AppData', 'Claude', 'claude_desktop_config.json'));
});
function fakeLogin() {
  vi.spyOn(ImapFlow.prototype, 'connect').mockResolvedValue(undefined);
  return vi
    .spyOn(ImapFlow.prototype, 'mailboxOpen')
    .mockResolvedValue({ exists: 100000 } as Awaited<ReturnType<ImapFlow['mailboxOpen']>>);
}
it('처음 연결할 때 읽기 전용으로 최근 한 건의 헤더만 확인해요', async () => {
  const open = fakeLogin();
  const fetch = vi
    .spyOn(ImapFlow.prototype, 'fetchOne')
    .mockResolvedValue({ seq: 1, uid: 1, envelope: { subject: '안내\n\x1b[1m' } } as Awaited<
      ReturnType<ImapFlow['fetchOne']>
    >);
  expect(await checkInbox('test@example.org', 'dummy')).toEqual({ ok: true, count: 100000, title: '안내  [1m' });
  expect(open).toHaveBeenCalledWith('INBOX', { readOnly: true });
  expect(fetch).toHaveBeenCalledExactlyOnceWith('*', { envelope: true });
});
it('빈 메일함도 정상으로 처리해요', async () => {
  fakeLogin().mockResolvedValue({ exists: 0 } as Awaited<ReturnType<ImapFlow['mailboxOpen']>>);
  expect(await checkInbox('test@example.org', 'dummy')).toEqual({ ok: true, count: 0 });
});
it('로그인 오류 원문을 표시하지 않아요', async () => {
  vi.spyOn(ImapFlow.prototype, 'connect').mockRejectedValue({ authenticationFailed: true, message: 'private' });
  const result = await checkInbox('test@example.org', 'dummy');
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain('private');
});

it('설치된 AI 앱만 찾아요', () => {
  const home = '/Users/me';
  const desktopDir = join(home, 'Library', 'Application Support', 'Claude');
  const none = detectApps({ platform: 'darwin', home, exists: () => false, runs: () => false });
  expect(none).toEqual({ claudeDesktop: undefined, claudeCode: false, codex: false });

  // 설정 파일이 아직 없어도 앱 폴더가 있으면 Claude Desktop으로 봐요
  const all = detectApps({
    platform: 'darwin',
    home,
    exists: (p) => p === desktopDir || p === join(home, '.codex'),
    runs: (c) => c === 'claude',
  });
  expect(all.claudeDesktop).toBe(join(desktopDir, 'claude_desktop_config.json'));
  expect(all.claudeCode).toBe(true);
  expect(all.codex).toBe(true);

  // Linux에는 Claude Desktop이 없고, codex 명령만 있어도 ChatGPT·Codex로 봐요
  const linux = detectApps({ platform: 'linux', home, exists: () => true, runs: (c) => c === 'codex' });
  expect(linux.claudeDesktop).toBeUndefined();
  expect(linux.codex).toBe(true);
});

it('앱 등록 명령은 공백이 있는 경로를 따옴표로 감싸요', () => {
  expect(claudeCodeAddArgs(command)).toEqual(['mcp', 'add', '--scope', 'user', 'naver-mail', '--', 'node', '/a b/stdio.js', '--personal']);
  expect(commandLine('codex', codexAddArgs(command))).toBe('codex mcp add naver-mail -- node "/a b/stdio.js" --personal');
});

it('Windows에서는 Store 버전 설정 위치를 먼저 찾아요', () => {
  const local = 'C:/Users/me/AppData/Local';
  const roaming = 'C:/Users/me/AppData/Roaming';
  const tree: Record<string, string[]> = {
    [join(local, 'Claude-Data')]: ['claude_pzs8sxrjxfjjc'],
    [join(local, 'Packages')]: ['Claude_pzs8sxrjxfjjc', 'Other_app'],
    // 최신 빌드로 옮겨 간 예전 폴더에는 표시 파일만 남아요
    [join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude')]: ['.user-data-left.claude_pzs8sxrjxfjjc'],
  };
  const list = (d: string) => tree[d] ?? [];
  expect(windowsClaudeDirs(roaming, local, list)).toEqual([join(local, 'Claude-Data', 'claude_pzs8sxrjxfjjc'), join(roaming, 'Claude')]);

  // 예전 Store 버전: Packages 안의 설정 폴더를 써요
  const legacy: Record<string, string[]> = {
    [join(local, 'Packages')]: ['Claude_pzs8sxrjxfjjc'],
    [join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude')]: ['claude_desktop_config.json'],
  };
  const dirs = windowsClaudeDirs(roaming, local, (d) => legacy[d] ?? []);
  expect(dirs[0]).toBe(join(local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude'));

  // 실제로 있는 첫 폴더를 골라요. Store 버전이 없으면 일반 설치 위치
  const found = detectApps({ platform: 'win32', appData: roaming, localAppData: local, list: () => [], exists: (p) => p === join(roaming, 'Claude'), runs: () => false });
  expect(found.claudeDesktop).toBe(join(roaming, 'Claude', 'claude_desktop_config.json'));
});

it('Windows 명령은 공백이 있는 인자만 따옴표로 감싸요', () => {
  expect(windowsCommand('claude', ['mcp', 'add', '--', 'C:\\Program Files\\nodejs\\node.exe', 'C:\\Users\\me\\.config\\stdio.mjs'])).toBe(
    'claude mcp add -- "C:\\Program Files\\nodejs\\node.exe" C:\\Users\\me\\.config\\stdio.mjs',
  );
});
