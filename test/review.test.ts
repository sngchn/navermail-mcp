import { it, expect, vi } from 'vitest';
import { FakeImap, asImap, addMessage, naverLikeState } from './fake-imap.js';
import { ImapPool } from '../src/mail/pool.js';
import { MailService } from '../src/mail/service.js';
import { parseDay } from '../src/mail/format.js';
import { loadHttpConfig, type AccessMode } from '../src/config.js';
import { OneTimeRegistry, TokenSigner, nowSeconds } from '../src/auth/tokens.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const target = { folder: 'INBOX', uidValidity: '1000', uids: [1] };
const criteria = { subject: 'news' };
function fixture(n = 1, accessMode: AccessMode = 'full') {
  const state = naverLikeState();
  const add = (subject = 'news') =>
    addMessage(state, 'INBOX', { subject, date: new Date(), from: { address: 'test@example.org' }, size: 100 });
  for (let i = 0; i < n; i++) add();
  const fake = new FakeImap(state);
  let first = true;
  const pool = new ImapPool(() => {
    if (first) {
      first = false;
      return asImap(fake);
    }
    return asImap(new FakeImap(state));
  }, 0);
  const mail = new MailService(pool, { accessMode });
  async function preview() {
    const p = await mail.trashBySearch(criteria);
    if (!p.dryRun || !p.previewToken) throw Error('missing preview');
    return { dryRun: false, expectedCount: p.matchCount, previewToken: p.previewToken };
  }
  return { state, add, fake, mail, preview, pool, inbox: state.folders.get('INBOX')!, trash: state.folders.get('휴지통')! };
}
it('같은 개수라도 다른 메일이면 이동을 중단해요', async () => {
  const { mail, inbox, trash, add, preview } = fixture();
  const p = await preview();
  inbox.messages.delete(1);
  add('news B');
  await expect(mail.trashBySearch(criteria, p)).rejects.toMatchObject({ code: 'PREVIEW_REQUIRED' });
  expect(trash.messages.size).toBe(0);
});
it('미리보기 생략, 만료, 변조, 조건 변경을 거부해요', async () => {
  const { mail, preview, trash } = fixture(3);
  const p = await preview();
  await expect(mail.trashBySearch({ largerThanKb: 0 }, p)).rejects.toThrow();
  await expect(mail.trashBySearch(criteria, { dryRun: false, expectedCount: 3 })).rejects.toThrow();
  await expect(mail.trashBySearch(criteria, { ...p, previewToken: p.previewToken + 'x' })).rejects.toThrow();
  await expect(mail.trashBySearch({ subject: 'new' }, p)).rejects.toThrow();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301000);
  try {
    await expect(mail.trashBySearch(criteria, p)).rejects.toThrow();
  } finally {
    clock.mockRestore();
  }
  expect(trash.messages.size).toBe(0);
});
it('플래그 변경 실패를 성공으로 보고하지 않아요', async () => {
  const { mail, fake, inbox } = fixture();
  fake.messageFlagsAdd = async () => false;
  expect(await mail.setFlags({ ...target, read: true })).toMatchObject({ updated: 0, unknown: 1, status: 'unknown' });
  expect(inbox.messages.get(1)?.flags.has('\\Seen')).toBe(false);
});
it('검색 거부와 빈 결과를 구별해요', async () => {
  const { mail, fake } = fixture();
  Object.assign(fake, { search: async () => false });
  await expect(mail.search({})).rejects.toMatchObject({ code: 'SEARCH_FAILED' });
  await expect(mail.moveToTrash(target)).rejects.toMatchObject({ code: 'SEARCH_FAILED' });
});
it('응답이 유실되면 재실행하지 않아요', async () => {
  const { mail, fake, trash, state } = fixture();
  const move = fake.messageMove.bind(fake);
  fake.messageMove = async (r, d) => {
    await move(r, d);
    fake.simulateDrop();
    throw Error('lost response');
  };
  expect(await mail.moveToTrash(target)).toMatchObject({ moved: 0, unknown: 1, notFound: [], status: 'unknown' });
  expect(state.connects).toBe(1);
  expect(trash.messages.size).toBe(1);
});
it('두 번째 배치 실패 후 확인된 메일만 되돌려요', async () => {
  const { mail, fake, trash, preview, inbox } = fixture(2001);
  const move = fake.messageMove.bind(fake);
  fake.messageMove = async (r, d) => (trash.messages.size ? false : move(r, d));
  const p = await preview();
  const result = await mail.trashBySearch(criteria, p);
  if (result.dryRun) throw Error();
  expect(result).toMatchObject({ status: 'partial', confirmed: 1000, unknown: 1000, notAttempted: 1, canUndo: true });
  expect(trash.messages.size).toBe(1000);
  fake.messageMove = move;
  expect(await mail.undoMove(result.operationId)).toMatchObject({ moved: 1000, canUndo: false });
  expect(inbox.messages.size).toBe(2001);
  await expect(mail.undoMove(result.operationId)).rejects.toThrow();
});
it('존재하지 않는 날짜와 역전 기간을 거부해요', async () => {
  expect(() => parseDay('2026-02-30')).toThrow();
  await expect(fixture().mail.search({ since: '2026-03-01', until: '2026-02-01' })).rejects.toThrow();
});
it('새 메일이 도착해도 커서로 중복 없이 읽어요', async () => {
  const { mail, add } = fixture(2);
  const p = await mail.search({}, { limit: 1 });
  add();
  expect((await mail.search({}, { limit: 1, cursor: p.nextCursor! })).items[0]?.uid).toBe(1);
  await expect(mail.search({ unread: true }, { cursor: p.nextCursor! })).rejects.toThrow();
});
it('일반 이동으로 휴지통에 보낼 수 없어요', async () => {
  const { mail, trash } = fixture();
  for (const destination of ['휴지통', 'trash'])
    await expect(mail.moveMessages({ ...target, destination })).rejects.toMatchObject({ code: 'TRASH_POLICY' });
  await expect(mail.moveToTrash({ ...target, uids: [1, 2] })).rejects.toThrow();
  expect(trash.messages.size).toBe(0);
});
it('서버가 선택적 이동을 지원하지 않으면 중지해요', async () => {
  const { mail, fake, trash } = fixture();
  fake.capabilities.clear();
  await expect(mail.moveToTrash(target)).rejects.toMatchObject({ code: 'MOVE_UNSUPPORTED' });
  expect(trash.messages.size).toBe(0);
});
it('서버에 UID 매핑이 없으면 이동 확인으로 표시하지 않아요', async () => {
  const { mail, fake } = fixture();
  Object.assign(fake, { messageMove: async () => ({}) });
  expect(await mail.moveToTrash(target)).toMatchObject({ unknown: 1, confirmed: 0, canUndo: false });
});
it('읽기 전용과 일반 정리 권한을 서비스에서도 강제해요', async () => {
  const { mail } = fixture(1, 'readonly');
  await expect(mail.setFlags({ ...target, read: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(fixture(1, 'organize').mail.moveToTrash(target)).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
it('취소하면 다음 배치를 실행하지 않아요', async () => {
  const { mail, preview, fake } = fixture(1001);
  const controller = new AbortController();
  const move = fake.messageMove.bind(fake);
  fake.messageMove = async (r, d) => {
    controller.abort();
    return move(r, d);
  };
  expect(await mail.trashBySearch(criteria, { ...(await preview()), signal: controller.signal })).toMatchObject({
    confirmed: 1000,
    notAttempted: 1,
    unknown: 0,
  });
});
it('선택 UID 미리보기와 복구에서 기존 휴지통 메일은 유지해요', async () => {
  const { mail, state, trash } = fixture(4);
  addMessage(state, '휴지통', { subject: 'news', date: new Date(), from: { address: 'test@example.org' } });
  const c = { folder: 'INBOX', uidValidity: '1000', selectedUids: [1, 3] };
  const pre = await mail.trashBySearch(c);
  if (!pre.dryRun) throw Error();
  const result = await mail.trashBySearch(c, { dryRun: false, expectedCount: 2, previewToken: pre.previewToken });
  if (result.dryRun) throw Error();
  expect(result.moved).toBe(2);
  await mail.undoMove(result.operationId);
  expect([...trash.messages.keys()]).toEqual([1]);
});
it('일회용 기록을 디스크에 저장하면 재시작 후에도 중복을 거부해요', () => {
  const dir = mkdtempSync(join(tmpdir(), 'navermail-test-'));
  try {
    const exp = nowSeconds() + 300;
    expect(new OneTimeRegistry(dir).consume('id', exp)).toBe(true);
    expect(new OneTimeRegistry(dir).consume('id', exp)).toBe(false);
    const signer = new TokenSigner('a'.repeat(48));
    expect(signer.verify('access', signer.sign('preview', { exp }))).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('인증 서버 주소를 검증하고 기본 권한을 제한해요', () => {
  const env = { PUBLIC_URL: 'https://mail.example.org', AUTH_SECRET: 'a'.repeat(48), OWNER_PASSWORD: 'example-only' };
  expect(loadHttpConfig(env)).toMatchObject({ MAIL_ACCESS_MODE: 'readonly', STRICT_REDIRECTS: true });
  for (const PUBLIC_URL of ['http://example.org', 'https://example.org/mcp'])
    expect(() => loadHttpConfig({ ...env, PUBLIC_URL })).toThrow();
});
it('빈 plain 본문은 HTML로 보완하고 텍스트 첨부는 읽지 않아요', async () => {
  const { mail, state } = fixture(0);
  const uid = addMessage(state, 'INBOX', {
    date: new Date(),
    subject: '테스트',
    from: { address: 'test@example.org' },
    bodyStructure: {
      type: 'multipart/mixed',
      childNodes: [
        { type: 'text/plain', part: '1', parameters: { name: '비공개.txt' } },
        { type: 'text/plain', part: '2' },
        { type: 'text/html', part: '3' },
      ],
    },
    parts: { '1': '첨부 내용', '2': ' ', '3': '<p>본문</p>' },
  });
  expect(await mail.readMessage({ uid })).toMatchObject({ body: '본문', attachments: [{ filename: '비공개.txt' }] });
});
it('미리보기 서명 재사용과 원본 폴더 변경을 구별해요', async () => {
  const { mail, preview, fake, inbox } = fixture();
  const p = await preview();
  Object.assign(fake, { messageMove: async () => false });
  expect(await mail.trashBySearch(criteria, p)).toMatchObject({ status: 'unknown' });
  await expect(mail.trashBySearch(criteria, p)).rejects.toThrow();
  const fresh = await preview();
  inbox.uidValidity = 1234n;
  fake.simulateDrop();
  await expect(mail.trashBySearch(criteria, fresh)).rejects.toThrow();
});
