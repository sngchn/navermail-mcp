import { it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, statSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appConfig, claudeConfigFile, savePrivate } from '../src/setup/personal.js';
import { checkInbox } from '../src/setup/inbox.js';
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
