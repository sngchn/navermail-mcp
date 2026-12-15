import type { FetchMessageObject, ListResponse, SearchObject } from 'imapflow';
import type { Readable } from 'node:stream';
import { clip, htmlToText, normalizeWhitespace, planBody, type AttachmentInfo } from './body.js';
import { chunk, compressUids, formatAddress, formatAddresses, makeDateFormatter, parseDay } from './format.js';
import type { ImapLike, ImapPool } from './pool.js';

export interface SearchCriteria {
  folder?: string;
  from?: string;
  to?: string;
  subject?: string;
  /** 헤더와 본문 전체에서 찾기 */
  text?: string;
  body?: string;
  /** YYYY-MM-DD, 이 날짜 포함 이후 */
  since?: string;
  /** YYYY-MM-DD, 이 날짜 포함 이전 */
  until?: string;
  unread?: boolean;
  flagged?: boolean;
  largerThanKb?: number;
}

export interface MessageSummary {
  uid: number;
  date: string;
  from: string;
  subject: string;
  unread: boolean;
  flagged: boolean;
  hasAttachments: boolean;
  sizeKb: number;
}

export interface FolderInfo {
  path: string;
  name: string;
  role?: string;
  total?: number;
  unread?: number;
}

export interface MailServiceOptions {
  trashFolder?: string;
  timeZone?: string;
  /** 폴더 목록 캐시 시간 */
  folderCacheMs?: number;
  /** 본문 다운로드 최대 바이트 */
  maxBodyBytes?: number;
}

export class MailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailError';
  }
}

const ROLE_FLAGS: Record<string, string> = {
  '\\Inbox': 'inbox',
  '\\Trash': 'trash',
  '\\Sent': 'sent',
  '\\Junk': 'spam',
  '\\Drafts': 'drafts',
  '\\Archive': 'archive',
};

/** SPECIAL-USE를 지원하지 않는 서버를 위한 이름 기반 추정 (네이버 한글 폴더 포함) */
const ROLE_NAMES: Record<string, string[]> = {
  inbox: ['inbox', '받은메일함', '받은편지함'],
  trash: ['휴지통', 'trash', 'deleted messages', 'deleted items', 'deleted'],
  sent: ['보낸메일함', '보낸편지함', 'sent messages', 'sent', 'sent items'],
  spam: ['스팸메일함', '스팸편지함', 'junk', 'spam', 'junk e-mail'],
  drafts: ['임시보관함', 'drafts', 'draft'],
};

const ROLE_ALIASES: Record<string, string> = {
  inbox: 'inbox', 받은메일함: 'inbox',
  trash: 'trash', 휴지통: 'trash',
  sent: 'sent', 보낸메일함: 'sent',
  spam: 'spam', junk: 'spam', 스팸: 'spam', 스팸메일함: 'spam',
  drafts: 'drafts', 임시보관함: 'drafts',
};

const SUMMARY_QUERY = { uid: true, flags: true, envelope: true, internalDate: true, size: true, bodyStructure: true } as const;
const MOVE_BATCH = 1000;
export const MAX_BULK = 10_000;

export class MailService {
  private folderCache: { at: number; list: ListResponse[] } | null = null;
  private readonly fmtDate: (d: Date | string | undefined) => string;
  private readonly opts: Required<Omit<MailServiceOptions, 'trashFolder'>> & { trashFolder?: string };

  constructor(private readonly pool: ImapPool, options: MailServiceOptions = {}) {
    this.opts = {
      timeZone: 'Asia/Seoul',
      folderCacheMs: 5 * 60_000,
      maxBodyBytes: 1024 * 1024,
      ...options,
    };
    this.fmtDate = makeDateFormatter(this.opts.timeZone);
  }

  // ── 폴더 ───────────────────────────────────────────────────

  async listFolders(withCounts = true): Promise<FolderInfo[]> {
    return this.pool.run(async (client) => {
      // LIST-STATUS를 지원하면 폴더 목록과 개수를 명령 한 번으로 받아요
      const list = await client.list(withCounts ? { statusQuery: { messages: true, unseen: true } } : undefined);
      this.folderCache = { at: Date.now(), list };
      return list
        .filter((f) => !f.flags?.has('\\Noselect'))
        .map((f) => ({
          path: f.path,
          name: f.name,
          role: roleOf(f),
          total: f.status?.messages,
          unread: f.status?.unseen,
        }));
    });
  }

  private async folders(client: ImapLike): Promise<ListResponse[]> {
    if (this.folderCache && Date.now() - this.folderCache.at < this.opts.folderCacheMs) return this.folderCache.list;
    const list = await client.list();
    this.folderCache = { at: Date.now(), list };
    return list;
  }

  /** "inbox", "휴지통", "Trash", 실제 경로 무엇이든 실제 폴더 경로로 바꿔요 */
  private async resolveFolder(client: ImapLike, input: string | undefined): Promise<string> {
    const raw = (input ?? 'INBOX').trim();
    if (raw.toUpperCase() === 'INBOX') return 'INBOX';
    const list = await this.folders(client);
    const exact = list.find((f) => f.path === raw);
    if (exact) return exact.path;
    const lower = raw.toLowerCase();
    const role = ROLE_ALIASES[lower] ?? ROLE_ALIASES[raw];
    if (role) {
      const found = this.findRole(list, role);
      if (found) return found;
    }
    const byName = list.find((f) => f.path.toLowerCase() === lower || f.name.toLowerCase() === lower);
    if (byName) return byName.path;
    throw new MailError(`'${raw}' 폴더를 찾을 수 없어요. list_folders로 폴더 이름을 확인해 주세요.`);
  }

  private findRole(list: ListResponse[], role: string): string | undefined {
    if (role === 'inbox') return 'INBOX';
    if (role === 'trash' && this.opts.trashFolder) return this.opts.trashFolder;
    const bySpecial = list.find((f) => roleOf(f) === role);
    if (bySpecial) return bySpecial.path;
    const names = ROLE_NAMES[role] ?? [];
    return list.find((f) => names.includes(f.name.toLowerCase()) || names.includes(f.path.toLowerCase()))?.path;
  }

  private async trashPath(client: ImapLike): Promise<string> {
    const path = this.findRole(await this.folders(client), 'trash');
    if (!path) throw new MailError('휴지통 폴더를 찾지 못했어요. 환경 변수 TRASH_FOLDER에 폴더 이름을 지정해 주세요.');
    return path;
  }

  // ── 검색 ───────────────────────────────────────────────────

  async search(criteria: SearchCriteria, page: { limit?: number; offset?: number } = {}) {
    const limit = clampInt(page.limit ?? 20, 1, 100);
    const offset = Math.max(0, Math.floor(page.offset ?? 0));
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, criteria.folder);
      const lock = await client.getMailboxLock(folder);
      try {
        // 1) 조건에 맞는 UID만 받아요 (본문·헤더는 아직 안 받음)
        const uids = await this.searchUids(client, criteria);
        // 2) 최신순 정렬 후 현재 페이지만 잘라서
        const pageUids = uids.slice().sort((a, b) => b - a).slice(offset, offset + limit);
        // 3) 그 페이지의 요약 정보를 FETCH 한 번으로 가져와요
        const items = await this.fetchSummaries(client, pageUids);
        return {
          folder,
          uidValidity: uidValidityOf(client),
          total: uids.length,
          offset,
          items,
          nextOffset: offset + pageUids.length < uids.length ? offset + pageUids.length : null,
        };
      } finally {
        lock.release();
      }
    });
  }

  private async searchUids(client: ImapLike, criteria: SearchCriteria): Promise<number[]> {
    const result = await client.search(buildSearchQuery(criteria), { uid: true });
    return Array.isArray(result) ? result : [];
  }

  private async fetchSummaries(client: ImapLike, uids: number[]): Promise<MessageSummary[]> {
    if (uids.length === 0) return [];
    const msgs = await client.fetchAll(compressUids(uids), SUMMARY_QUERY, { uid: true });
    return msgs.map((m) => this.toSummary(m)).sort((a, b) => b.uid - a.uid);
  }

  private toSummary(m: FetchMessageObject): MessageSummary {
    const flags = m.flags ?? new Set<string>();
    return {
      uid: m.uid,
      date: this.fmtDate(m.envelope?.date ?? m.internalDate),
      from: formatAddress(m.envelope?.from?.[0]),
      subject: m.envelope?.subject ?? '(제목 없음)',
      unread: !flags.has('\\Seen'),
      flagged: flags.has('\\Flagged'),
      hasAttachments: planBody(m.bodyStructure).attachments.length > 0,
      sizeKb: Math.ceil((m.size ?? 0) / 1024),
    };
  }

  // ── 읽기 ───────────────────────────────────────────────────

  async readMessage(input: { folder?: string; uid: number; maxChars?: number; markAsRead?: boolean; uidValidity?: string }) {
    const maxChars = clampInt(input.maxChars ?? 20_000, 500, 200_000);
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const lock = await client.getMailboxLock(folder);
      try {
        assertUidValidity(client, input.uidValidity);
        const msg = await client.fetchOne(
          String(input.uid),
          { uid: true, envelope: true, flags: true, internalDate: true, size: true, bodyStructure: true, headers: ['list-unsubscribe'] },
          { uid: true },
        );
        if (!msg) throw new MailError(`${folder}에 UID ${input.uid} 메일이 없어요. 이미 옮겨졌을 수 있어요.`);

        const plan = planBody(msg.bodyStructure);
        let text = '';
        if (plan.textPart) {
          // 본문 파트만 내려받아요. 첨부파일은 받지 않아요
          const dl = await client.download(String(input.uid), plan.textPart.part, { uid: true, maxBytes: this.opts.maxBodyBytes });
          const raw = dl.content ? await streamToString(dl.content) : '';
          text = plan.textPart.html ? htmlToText(raw) : normalizeWhitespace(raw);
        }
        if (input.markAsRead && !msg.flags?.has('\\Seen')) {
          await client.messageFlagsAdd(String(input.uid), ['\\Seen'], { uid: true });
        }
        const body = clip(text, maxChars);
        const env = msg.envelope;
        return {
          folder,
          uid: msg.uid,
          uidValidity: uidValidityOf(client),
          date: this.fmtDate(env?.date ?? msg.internalDate),
          from: formatAddress(env?.from?.[0]),
          to: formatAddresses(env?.to),
          cc: formatAddresses(env?.cc),
          replyTo: formatAddresses(env?.replyTo),
          subject: env?.subject ?? '(제목 없음)',
          messageId: env?.messageId,
          unread: input.markAsRead ? false : !msg.flags?.has('\\Seen'),
          flagged: msg.flags?.has('\\Flagged') ?? false,
          isMailingList: Boolean(msg.headers && msg.headers.length > 0 && /list-unsubscribe:/i.test(msg.headers.toString())),
          attachments: plan.attachments satisfies AttachmentInfo[],
          body: body.text,
          bodyTruncated: body.truncated,
        };
      } finally {
        lock.release();
      }
    });
  }

  // ── 정리 (휴지통·이동·플래그) ─────────────────────────────────

  async moveToTrash(input: { folder?: string; uids: number[]; uidValidity?: string }) {
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const trash = await this.trashPath(client);
      if (folder === trash) throw new MailError('이미 휴지통에 있는 메일이에요. 영구 삭제는 지원하지 않아요.');
      return this.moveUids(client, folder, trash, input.uids, input.uidValidity);
    });
  }

  async moveMessages(input: { folder?: string; uids: number[]; destination: string; uidValidity?: string }) {
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const destination = await this.resolveFolder(client, input.destination);
      if (folder === destination) throw new MailError('같은 폴더로는 옮길 수 없어요.');
      return this.moveUids(client, folder, destination, input.uids, input.uidValidity);
    });
  }

  /**
   * 검색 조건으로 한꺼번에 휴지통 이동.
   * dryRun(기본값)이면 개수와 미리보기만 돌려주고 아무것도 바꾸지 않아요.
   * 실제 실행은 dryRun=false와 함께 미리보기에서 본 개수(expectedCount)를 넘겨야 해요.
   * 그 사이 메일이 새로 와서 개수가 달라지면 실행하지 않아요.
   */
  async trashBySearch(criteria: SearchCriteria, opts: { dryRun?: boolean; expectedCount?: number; sampleSize?: number } = {}) {
    const dryRun = opts.dryRun ?? true;
    if (!hasAnyCriteria(criteria)) {
      throw new MailError('검색 조건이 하나 이상 필요해요. 폴더 전체를 한 번에 비우는 건 막아 두었어요.');
    }
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, criteria.folder);
      const trash = await this.trashPath(client);
      if (folder === trash) throw new MailError('휴지통 안의 메일은 다시 휴지통으로 옮길 수 없어요.');

      const lock = await client.getMailboxLock(folder);
      try {
        const uids = (await this.searchUids(client, criteria)).sort((a, b) => b - a);
        if (dryRun) {
          const sample = await this.fetchSummaries(client, uids.slice(0, clampInt(opts.sampleSize ?? 10, 0, 50)));
          return {
            dryRun: true as const,
            folder,
            trashFolder: trash,
            matchCount: uids.length,
            sample,
            next:
              uids.length === 0
                ? '조건에 맞는 메일이 없어요.'
                : uids.length > MAX_BULK
                  ? `한 번에 최대 ${MAX_BULK}개까지 옮길 수 있어요. 조건을 좁혀 주세요.`
                  : `실제로 옮기려면 같은 조건에 dryRun=false, expectedCount=${uids.length}를 넣어 다시 호출하세요.`,
          };
        }
        if (opts.expectedCount === undefined) {
          throw new MailError('실행하려면 미리보기에서 확인한 개수를 expectedCount로 넣어 주세요.');
        }
        if (uids.length !== opts.expectedCount) {
          throw new MailError(
            `미리보기 이후 조건에 맞는 메일 수가 바뀌었어요 (${opts.expectedCount}개 → ${uids.length}개). 다시 미리보기를 해 주세요.`,
          );
        }
        if (uids.length > MAX_BULK) throw new MailError(`한 번에 최대 ${MAX_BULK}개까지 옮길 수 있어요.`);
        const moved = await this.moveLocked(client, uids, trash);
        return { dryRun: false as const, folder, trashFolder: trash, moved };
      } finally {
        lock.release();
      }
    });
  }

  async setFlags(input: { folder?: string; uids: number[]; read?: boolean; flagged?: boolean; uidValidity?: string }) {
    if (input.read === undefined && input.flagged === undefined) throw new MailError('read 또는 flagged 중 하나는 지정해야 해요.');
    const uids = validateUids(input.uids);
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const lock = await client.getMailboxLock(folder);
      try {
        assertUidValidity(client, input.uidValidity);
        const existing = await this.existingUids(client, uids);
        const add: string[] = [];
        const remove: string[] = [];
        if (input.read !== undefined) (input.read ? add : remove).push('\\Seen');
        if (input.flagged !== undefined) (input.flagged ? add : remove).push('\\Flagged');
        for (const part of chunk(existing, MOVE_BATCH)) {
          const range = compressUids(part);
          if (add.length) await client.messageFlagsAdd(range, add, { uid: true });
          if (remove.length) await client.messageFlagsRemove(range, remove, { uid: true });
        }
        return { folder, updated: existing.length, notFound: diff(uids, existing) };
      } finally {
        lock.release();
      }
    });
  }

  private async moveUids(client: ImapLike, from: string, to: string, rawUids: number[], uidValidity?: string) {
    const uids = validateUids(rawUids);
    const lock = await client.getMailboxLock(from);
    try {
      assertUidValidity(client, uidValidity);
      const existing = await this.existingUids(client, uids);
      const moved = await this.moveLocked(client, existing, to);
      return { from, to, moved, notFound: diff(uids, existing) };
    } finally {
      lock.release();
    }
  }

  /** 잠금이 걸린 상태에서 UID를 나눠 MOVE (서버가 MOVE를 지원하지 않으면 imapflow가 COPY+삭제로 처리) */
  private async moveLocked(client: ImapLike, uids: number[], to: string): Promise<number> {
    let moved = 0;
    for (const part of chunk(uids, MOVE_BATCH)) {
      const res = await client.messageMove(compressUids(part), to, { uid: true });
      if (res === false) throw new MailError(`'${to}' 폴더로 옮기지 못했어요.`);
      moved += part.length;
    }
    return moved;
  }

  /** 실제로 존재하는 UID만 추려요 (없는 UID를 옮겼다고 잘못 보고하지 않도록) */
  private async existingUids(client: ImapLike, uids: number[]): Promise<number[]> {
    if (uids.length === 0) return [];
    const found = await client.search({ uid: compressUids(uids) }, { uid: true });
    const set = new Set(Array.isArray(found) ? found : []);
    return uids.filter((u) => set.has(u));
  }
}

// ── 순수 함수들 (테스트하기 쉽게 분리) ──────────────────────────

export function buildSearchQuery(c: SearchCriteria): SearchObject {
  const q: SearchObject = {};
  if (c.from) q.from = c.from;
  if (c.to) q.to = c.to;
  if (c.subject) q.subject = c.subject;
  if (c.text) q.text = c.text;
  if (c.body) q.body = c.body;
  if (c.since) q.since = parseDay(c.since);
  // IMAP BEFORE는 "그 날짜 미만"이라, 포함하려면 하루를 더해요
  if (c.until) q.before = parseDay(c.until, 1);
  if (c.unread !== undefined) q.seen = !c.unread;
  if (c.flagged !== undefined) q.flagged = c.flagged;
  if (c.largerThanKb !== undefined) q.larger = Math.max(0, Math.floor(c.largerThanKb * 1024));
  if (Object.keys(q).length === 0) q.all = true;
  return q;
}

export function hasAnyCriteria(c: SearchCriteria): boolean {
  const q = buildSearchQuery(c);
  return !q.all;
}

function roleOf(f: ListResponse): string | undefined {
  if (f.specialUse && ROLE_FLAGS[f.specialUse]) return ROLE_FLAGS[f.specialUse];
  if (f.path.toUpperCase() === 'INBOX') return 'inbox';
  for (const [role, names] of Object.entries(ROLE_NAMES)) if (names.includes(f.name.toLowerCase())) return role;
  return undefined;
}

function uidValidityOf(client: ImapLike): string | undefined {
  return client.mailbox ? String(client.mailbox.uidValidity) : undefined;
}

function assertUidValidity(client: ImapLike, expected?: string) {
  if (expected === undefined) return;
  const actual = uidValidityOf(client);
  if (actual !== undefined && actual !== expected) {
    throw new MailError('폴더의 UID 체계가 바뀌었어요. 다시 검색한 뒤 새 UID로 시도해 주세요.');
  }
}

function validateUids(uids: number[]): number[] {
  const clean = [...new Set(uids)].filter((n) => Number.isInteger(n) && n > 0);
  if (clean.length === 0) throw new MailError('UID를 하나 이상 넣어 주세요.');
  if (clean.length > MAX_BULK) throw new MailError(`한 번에 최대 ${MAX_BULK}개까지 처리할 수 있어요.`);
  return clean;
}

const diff = (all: number[], present: number[]) => {
  const set = new Set(present);
  return all.filter((u) => !set.has(u));
};

const clampInt = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(n)));

async function streamToString(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
}
