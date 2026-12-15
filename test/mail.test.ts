import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImapPool, MailAuthError } from '../src/mail/pool.js';
import { MailError, MailService } from '../src/mail/service.js';
import { FakeImap, addMessage, asImap, naverLikeState, type FakeState } from './fake-imap.js';

function setup(state: FakeState = naverLikeState(), idleCloseMs = 0) {
  const clients: FakeImap[] = [];
  const pool = new ImapPool(() => {
    const c = new FakeImap(state);
    clients.push(c);
    return asImap(c);
  }, idleCloseMs);
  const mail = new MailService(pool, { accessMode: 'full' });
  return { state, pool, mail, clients };
}

const day = (d: string) => new Date(`${d}T03:00:00Z`);

function seed(state: FakeState) {
  const uids: number[] = [];
  for (let i = 1; i <= 30; i++) {
    uids.push(
      addMessage(state, 'INBOX', {
        from: { name: i % 3 === 0 ? '쿠팡' : '친구', address: i % 3 === 0 ? 'no-reply@coupang.com' : 'friend@naver.com' },
        subject: i % 3 === 0 ? `[광고] 특가 ${i}` : `안부 ${i}`,
        date: day(`2026-11-${String(i).padStart(2, '0')}`),
        flags: i % 2 === 0 ? ['\\Seen'] : [],
        parts: { '1': `본문 ${i}` },
      }),
    );
  }
  return uids;
}

describe('ImapPool', () => {
  it('동시에 여러 요청이 와도 연결은 한 번만 만들어요', async () => {
    const { pool, state } = setup();
    await Promise.all(Array.from({ length: 10 }, () => pool.run(async (c) => c.list())));
    expect(state.connects).toBe(1);
  });

  it('이후 요청도 같은 연결을 재사용해요 (매번 로그인하지 않음)', async () => {
    const { mail, state } = setup();
    seed(state);
    for (let i = 0; i < 5; i++) await mail.search({}, { limit: 5 });
    expect(state.connects).toBe(1);
    // 같은 폴더면 SELECT도 다시 하지 않아요
    expect(state.calls.select).toBe(1);
  });

  it('연결이 끊기면 다시 연결하고 실패한 작업을 한 번 재시도해요', async () => {
    const { pool, clients, state } = setup();
    await pool.run(async (c) => c.list());
    let first = true;
    const result = await pool.run(async (c) => {
      if (first) {
        first = false;
        clients[0]!.simulateDrop();
        throw new Error('Connection not available');
      }
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(state.connects).toBe(2);
  });

  it('연결은 살아 있는데 난 오류는 재시도하지 않아요', async () => {
    const { pool } = setup();
    const fn = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(pool.run(fn)).rejects.toThrow('boom');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('로그인 실패는 알기 쉬운 오류로 바꿔요', async () => {
    const { pool, state } = setup();
    state.failAuth = true;
    await expect(pool.run(async (c) => c.list())).rejects.toBeInstanceOf(MailAuthError);
  });

  it('일정 시간 쓰지 않으면 연결을 닫아요', async () => {
    const { pool, state, clients } = setup(naverLikeState(), 30);
    await pool.run(async (c) => c.list());
    await new Promise((r) => setTimeout(r, 80));
    expect(state.calls.logout).toBe(1);
    expect(clients[0]!.usable).toBe(false);
  });
});

describe('MailService', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
    seed(ctx.state);
  });

  it('폴더 목록과 역할(받은·휴지통·스팸)을 한글 이름으로도 알아봐요', async () => {
    const folders = await ctx.mail.listFolders();
    expect(folders.find((f) => f.path === 'INBOX')).toMatchObject({ role: 'inbox', total: 30, unread: 15 });
    expect(folders.find((f) => f.path === '휴지통')?.role).toBe('trash');
    expect(folders.find((f) => f.path === '스팸메일함')?.role).toBe('spam');
    expect(folders.find((f) => f.path === '보낸메일함')?.role).toBe('sent');
  });

  it('최신순으로 페이지를 나누고, 페이지마다 FETCH는 한 번만 해요', async () => {
    const page1 = await ctx.mail.search({}, { limit: 10 });
    expect(page1.total).toBe(30);
    expect(page1.items.map((m) => m.uid)).toEqual([30, 29, 28, 27, 26, 25, 24, 23, 22, 21]);
    expect(page1.nextOffset).toBe(10);
    expect(ctx.state.calls.fetch).toBe(1);

    const last = await ctx.mail.search({}, { limit: 10, offset: 20 });
    expect(last.items.at(-1)?.uid).toBe(1);
    expect(last.nextOffset).toBeNull();
  });

  it('정렬되지 않은 UID와 사라진 커서 경계도 중복 없이 처리해요', async () => {
    await ctx.mail.search({});
    const search = vi.spyOn(ctx.clients[0]!, 'search');
    search.mockResolvedValueOnce([9, 3, 29, 6, 14]);
    const first = await ctx.mail.search({}, { limit: 2 });
    expect(first.items.map((m) => m.uid)).toEqual([29, 14]);
    search.mockResolvedValueOnce([30, 9, 3, 29, 6]);
    const second = await ctx.mail.search({}, { cursor: first.nextCursor!, limit: 3 });
    expect(second.items.map((m) => m.uid)).toEqual([9, 6, 3]);
    expect(second.nextCursor).toBeNull();
    expect((await ctx.mail.search({}, { offset: 300 })).items).toEqual([]);
  });

  it('보낸 사람·안 읽음·날짜 조건으로 찾아요', async () => {
    const res = await ctx.mail.search({ from: 'coupang', unread: true, since: '2026-11-10', until: '2026-11-21' });
    // 쿠팡(3의 배수) 중 홀수(안 읽음)이고 11/10~11/21: 15, 21
    expect(res.items.map((m) => m.uid)).toEqual([21, 15]);
    expect(res.items[0]).toMatchObject({
      from: '쿠팡 <no-reply@coupang.com>',
      subject: '[광고] 특가 21',
      unread: true,
      date: '2026-11-21 12:00',
    });
  });

  it('메일을 읽어도 읽음 상태는 바뀌지 않아요 (BODY.PEEK)', async () => {
    const msg = await ctx.mail.readMessage({ uid: 1 });
    expect(msg.body).toBe('본문 1');
    expect(msg.unread).toBe(true);
    const again = await ctx.mail.search({ unread: true });
    expect(again.items.some((m) => m.uid === 1)).toBe(true);
  });

  it('HTML 메일은 텍스트로 바꾸고 첨부파일은 내려받지 않아요', async () => {
    const uid = addMessage(ctx.state, 'INBOX', {
      from: { address: 'shop@example.com' },
      subject: '주문 확인',
      date: day('2026-12-01'),
      headers: 'List-Unsubscribe: <mailto:u@example.com>\r\n',
      bodyStructure: {
        type: 'multipart/mixed',
        childNodes: [
          { type: 'text/html', part: '1' },
          {
            type: 'image/png',
            part: '2',
            size: 5000,
            disposition: 'attachment',
            dispositionParameters: { filename: 'a.png' },
          },
        ],
      },
      parts: { '1': '<p>주문이&nbsp;<b>완료</b>됐어요</p>', '2': 'BINARY' },
    });
    const msg = await ctx.mail.readMessage({ uid, maxChars: 500 });
    expect(msg.body).toBe('주문이 완료됐어요');
    expect(msg.isMailingList).toBe(true);
    expect(msg.attachments).toHaveLength(1);
    expect(ctx.state.calls.download).toBe(1);
  });

  it('긴 본문은 maxChars에서 잘라요', async () => {
    const uid = addMessage(ctx.state, 'INBOX', {
      from: { address: 'a@b.c' },
      subject: 'long',
      date: day('2026-12-02'),
      parts: { '1': '가'.repeat(2000) },
    });
    const msg = await ctx.mail.readMessage({ uid, maxChars: 500 });
    expect(msg.body.length).toBe(501);
    expect(msg.bodyTruncated).toBe(true);
  });

  it('없는 UID는 분명하게 알려줘요', async () => {
    await expect(ctx.mail.readMessage({ uid: 999 })).rejects.toBeInstanceOf(MailError);
  });

  it('UID로 영수증 폴더에 옮기고, 없는 UID는 따로 알려줘요', async () => {
    const res = await ctx.mail.moveMessages({
      folder: 'INBOX',
      uidValidity: '1000',
      uids: [1, 2, 999],
      destination: '영수증',
    });
    expect(res).toMatchObject({ from: 'INBOX', to: '영수증', moved: 2, notFound: [999] });
    expect(ctx.state.folders.get('영수증')!.messages.size).toBe(2);
    expect(ctx.state.folders.get('INBOX')!.messages.size).toBe(28);
  });

  it('여러 개를 옮길 때도 명령 한 번으로 처리해요', async () => {
    await ctx.mail.moveMessages({
      folder: 'INBOX',
      uidValidity: '1000',
      destination: '영수증',
      uids: Array.from({ length: 20 }, (_, i) => i + 1),
    });
    expect(ctx.state.calls.move).toBe(1);
  });

  it('휴지통의 메일을 다시 휴지통으로 보내는 건 막아요', async () => {
    await expect(ctx.mail.moveToTrash({ uidValidity: '1000', folder: '휴지통', uids: [1] })).rejects.toThrow('이미 휴지통');
  });

  it('폴더가 바뀌었으면(uidValidity 불일치) 안전하게 멈춰요', async () => {
    await expect(ctx.mail.moveToTrash({ folder: 'INBOX', uids: [1], uidValidity: '42' })).rejects.toThrow('UID 체계');
    expect(ctx.state.folders.get('휴지통')!.messages.size).toBe(0);
  });

  it('휴지통에서 받은메일함으로 되돌릴 수 있어요', async () => {
    await ctx.mail.moveToTrash({ folder: 'INBOX', uidValidity: '1000', uids: [5] });
    const res = await ctx.mail.moveMessages({ uidValidity: '1000', folder: 'trash', uids: [1], destination: 'inbox' });
    expect(res).toMatchObject({ from: '휴지통', to: 'INBOX', moved: 1 });
  });

  it('미리보기는 아무것도 옮기지 않고 개수와 예시만 보여줘요', async () => {
    const preview = await ctx.mail.trashBySearch({ from: 'coupang' }, { dryRun: true, sampleSize: 3 });
    expect(preview).toMatchObject({ dryRun: true, matchCount: 10, trashFolder: '휴지통' });
    if (preview.dryRun) {
      expect(preview.sample.map((m) => m.uid)).toEqual([30, 27, 24]);
      expect(preview.oldest?.uid).toBe(3);
      expect(ctx.state.calls.fetch).toBe(1);
    }
    expect(ctx.state.calls.move ?? 0).toBe(0);
    expect(ctx.state.folders.get('INBOX')!.messages.size).toBe(30);
  });

  it('expectedCount가 맞을 때만 실제로 옮겨요', async () => {
    await expect(ctx.mail.trashBySearch({ from: 'coupang' }, { dryRun: false })).rejects.toThrow('미리보기');
    const preview = await ctx.mail.trashBySearch({ from: 'coupang' });
    if (!preview.dryRun) throw Error();
    const previewToken = preview.previewToken;
    await expect(
      ctx.mail.trashBySearch({ from: 'coupang' }, { dryRun: false, previewToken, expectedCount: 9 }),
    ).rejects.toThrow('바뀌었어요');
    expect(ctx.state.folders.get('INBOX')!.messages.size).toBe(30);

    const done = await ctx.mail.trashBySearch({ from: 'coupang' }, { dryRun: false, previewToken, expectedCount: 10 });
    expect(done).toMatchObject({ dryRun: false, moved: 10 });
    expect(ctx.state.folders.get('INBOX')!.messages.size).toBe(20);
  });

  it('조건 없이 폴더 전체를 휴지통으로 보내는 건 막아요', async () => {
    await expect(ctx.mail.trashBySearch({ folder: 'INBOX' }, { dryRun: true })).rejects.toThrow('검색 조건');
  });

  it('읽음·중요 표시를 한 번에 바꿔요', async () => {
    const res = await ctx.mail.setFlags({
      folder: 'INBOX',
      uidValidity: '1000',
      uids: [1, 3, 5],
      read: true,
      flagged: true,
    });
    expect(res).toMatchObject({ updated: 3, notFound: [] });
    const unreadLeft = await ctx.mail.search({ unread: true });
    expect(unreadLeft.total).toBe(12);
    const flagged = await ctx.mail.search({ flagged: true });
    expect(flagged.items.map((m) => m.uid)).toEqual([5, 3, 1]);
  });

  it('없는 폴더 이름은 알기 쉽게 알려줘요', async () => {
    await expect(ctx.mail.search({ folder: '없는폴더' })).rejects.toThrow('list_folders');
  });

  it('TRASH_FOLDER 설정이 있으면 그 폴더를 휴지통으로 써요', async () => {
    const custom = new MailService(ctx.pool, { accessMode: 'full', trashFolder: '영수증' });
    const res = await custom.moveToTrash({ folder: 'INBOX', uidValidity: '1000', uids: [1] });
    expect(res.to).toBe('영수증');
  });
});
