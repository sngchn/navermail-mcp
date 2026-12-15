import { TokenSigner, OneTimeRegistry, randomId, nowSeconds } from '../auth/tokens.js';
import type { AccessMode } from '../config.js';
import { ExpiringStore, fingerprint, outcome, type Receipt } from './operations.js';
import type { FetchMessageObject, ListResponse, SearchObject } from 'imapflow';
import type { Readable } from 'node:stream';
import { clip, htmlToText, normalizeWhitespace, planBody, type AttachmentInfo } from './body.js';
import { chunk, compressUids, formatAddress, formatAddresses, makeDateFormatter, parseDay } from './format.js';
import type { ImapLike, ImapPool } from './pool.js';

export interface SearchCriteria {
  folder?: string;
  selectedUids?: number[];
  uidValidity?: string;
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
  internalDate: string;
  to: string[];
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
  accessMode?: AccessMode;
  trashFolder?: string;
  timeZone?: string;
  /** 폴더 목록 캐시 시간 */
  folderCacheMs?: number;
  /** 본문 다운로드 최대 바이트 */
  maxBodyBytes?: number;
}

export class MailError extends Error {
  constructor(
    message: string,
    readonly code = 'INVALID_REQUEST',
  ) {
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
  inbox: 'inbox',
  받은메일함: 'inbox',
  trash: 'trash',
  휴지통: 'trash',
  sent: 'sent',
  보낸메일함: 'sent',
  spam: 'spam',
  junk: 'spam',
  스팸: 'spam',
  스팸메일함: 'spam',
  drafts: 'drafts',
  임시보관함: 'drafts',
};

const SUMMARY_QUERY = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  size: true,
  bodyStructure: true,
} as const;
const MOVE_BATCH = 1000;
export const MAX_BULK = 10_000;

type Target = { folder: string; uids: number[]; uidValidity: string; signal?: AbortSignal };
export class MailService {
  private readonly previews: OneTimeRegistry;
  private readonly signer: TokenSigner;
  private readonly receipts = new ExpiringStore<Receipt>(900_000);
  get accessMode() {
    return this.opts.accessMode;
  }
  private requireWrite(trash = false) {
    if (this.accessMode === 'readonly' || (trash && this.accessMode !== 'full'))
      throw new MailError('설정에서 해당 변경 권한을 허용해야 해요.', 'FORBIDDEN');
  }
  private folderCache: { at: number; list: ListResponse[] } | null = null;
  private readonly fmtDate: (d: Date | string | undefined) => string;
  private readonly opts: Required<Omit<MailServiceOptions, 'trashFolder'>> & { trashFolder?: string };

  constructor(
    private readonly pool: ImapPool,
    options: MailServiceOptions = {},
    preview?: { secret: string; stateDir?: string },
  ) {
    this.previews = new OneTimeRegistry(preview?.stateDir);
    this.signer = new TokenSigner(preview?.secret ?? randomId(48));
    this.opts = {
      accessMode: 'readonly',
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
    const list = (await this.folders(client)).filter((f) => !f.flags?.has('\\Noselect'));
    const exact = list.find((f) => f.path === raw);
    if (exact) return exact.path;
    const lower = raw.toLowerCase();
    const role = ROLE_ALIASES[lower] ?? ROLE_ALIASES[raw];
    if (role) {
      const found = this.findRole(list, role);
      if (found) return found;
    }
    const byName = list.filter((f) => f.path.toLowerCase() === lower || f.name.toLowerCase() === lower);
    if (byName.length > 1) throw new MailError('같은 이름의 폴더가 여러 개예요. 전체 경로를 사용하세요.');
    if (byName[0]) return byName[0].path;
    throw new MailError(`'${raw}' 폴더를 찾을 수 없어요. list_folders로 폴더 이름을 확인해 주세요.`);
  }

  private findRole(list: ListResponse[], role: string): string | undefined {
    if (role === 'inbox') return 'INBOX';
    const selectable = list.filter((f) => !f.flags?.has('\\Noselect'));
    if (role === 'trash' && this.opts.trashFolder) return selectable.find((f) => f.path === this.opts.trashFolder)?.path;
    const exact = selectable.filter((f) => f.specialUse && ROLE_FLAGS[f.specialUse] === role);
    const candidates = exact.length ? exact : selectable.filter((f) => roleOf(f) === role);
    if (candidates.length > 1) throw new MailError('폴더 역할이 모호해요. 전체 경로나 TRASH_FOLDER를 지정하세요.');
    return candidates[0]?.path;
  }

  private async trashPath(client: ImapLike): Promise<string> {
    const path = this.findRole(await this.folders(client), 'trash');
    if (!path || path.toUpperCase() === 'INBOX')
      throw new MailError('휴지통 폴더를 찾지 못했어요. 환경 변수 TRASH_FOLDER에 폴더 이름을 지정해 주세요.');
    return path;
  }

  // ── 검색 ───────────────────────────────────────────────────

  async search(criteria: SearchCriteria, page: { limit?: number; offset?: number; cursor?: string } = {}) {
    const limit = clampInt(page.limit ?? 20, 1, 100);
    const offset = Math.max(0, Math.floor(page.offset ?? 0));
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, criteria.folder);
      const lock = await client.getMailboxLock(folder);
      try {
        const generation = uidValidityOf(client);
        const key = fingerprint(criteria, folder, generation);
        let before = Infinity;
        if (page.cursor) {
          const [tag, last, ...extra] = page.cursor.split('.');
          before = Number(last);
          if (offset || extra.length || tag !== key || !Number.isSafeInteger(before) || before < 1)
            throw new MailError('검색 조건이나 폴더가 달라졌어요. 첫 페이지부터 다시 검색하세요.', 'INVALID_CURSOR');
        }
        const uids = await this.searchUids(client, criteria);
        // SEARCH 결과가 이미 오름차순이면 전체 복사와 정렬을 생략해요. fetchSummaries가 페이지를 내림차순으로 정렬해요.
        const ascending = uids.every((uid, i) => i === 0 || uid > uids[i - 1]!);
        const ordered = ascending ? uids : uids.slice().sort((a, b) => a - b);
        let end = ordered.length;
        if (page.cursor) {
          let lo = 0;
          while (lo < end) {
            const mid = Math.floor((lo + end) / 2);
            if (ordered[mid]! < before) lo = mid + 1;
            else end = mid;
          }
        }
        end = Math.max(0, end - offset);
        const start = Math.max(0, end - limit);
        const pageUids = ordered.slice(start, end);
        const more = start > 0;
        const items = await this.fetchSummaries(client, pageUids);
        return {
          folder,
          uidValidity: uidValidityOf(client),
          total: uids.length,
          offset,
          items,
          nextCursor: more ? key + '.' + pageUids[0] : null,
          nextOffset: !page.cursor && more ? offset + pageUids.length : null,
          timeZone: this.opts.timeZone,
          order: 'uid_desc',
        };
      } finally {
        lock.release();
      }
    });
  }

  private async searchUids(client: ImapLike, criteria: SearchCriteria): Promise<number[]> {
    const result = await client.search(buildSearchQuery(criteria), { uid: true });
    if (!Array.isArray(result)) throw new MailError('메일 서버가 검색을 거절했어요. 조건을 확인하세요.', 'SEARCH_FAILED');
    return result;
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
      internalDate: this.fmtDate(m.internalDate),
      to: formatAddresses(m.envelope?.to),
      from: formatAddress(m.envelope?.from?.[0]),
      subject: m.envelope?.subject ?? '(제목 없음)',
      unread: !flags.has('\\Seen'),
      flagged: flags.has('\\Flagged'),
      hasAttachments: planBody(m.bodyStructure).attachments.length > 0,
      sizeKb: Math.ceil((m.size ?? 0) / 1024),
    };
  }

  // ── 읽기 ───────────────────────────────────────────────────

  async readMessage(input: { folder?: string; uid: number; maxChars?: number; startChar?: number; uidValidity?: string }) {
    const maxChars = clampInt(input.maxChars ?? 20_000, 500, 200_000);
    return this.pool.run(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const lock = await client.getMailboxLock(folder);
      try {
        assertUidValidity(client, input.uidValidity);
        const msg = await client.fetchOne(
          String(input.uid),
          {
            uid: true,
            envelope: true,
            flags: true,
            internalDate: true,
            size: true,
            bodyStructure: true,
            headers: ['list-unsubscribe'],
          },
          { uid: true },
        );
        if (!msg) throw new MailError(`${folder}에 UID ${input.uid} 메일이 없어요. 이미 옮겨졌을 수 있어요.`);

        const plan = planBody(msg.bodyStructure);
        let text = '';
        let downloadLimited = false;
        const candidates = [plan.textPart, plan.fallbackHtml ? { part: plan.fallbackHtml, html: true } : undefined];
        for (const candidate of candidates) {
          if (!candidate || text || downloadLimited) break;
          // 본문 파트만 내려받아요. 첨부파일은 받지 않아요
          const dl = await client.download(String(input.uid), candidate.part, {
            uid: true,
            maxBytes: this.opts.maxBodyBytes,
          });
          if (!dl?.content) throw new MailError('본문 다운로드 실패', 'BODY_FAILED');
          const raw = await streamToString(dl.content);
          downloadLimited = Buffer.byteLength(raw) >= this.opts.maxBodyBytes;
          text = candidate.html ? htmlToText(raw) : normalizeWhitespace(raw);
        }
        const start = input.startChar ?? 0;
        const body = clip(text.slice(start), maxChars);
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
          unread: !msg.flags?.has('\\Seen'),
          flagged: msg.flags?.has('\\Flagged') ?? false,
          isMailingList: Boolean(msg.headers && msg.headers.length > 0 && /list-unsubscribe:/i.test(msg.headers.toString())),
          attachments: plan.attachments satisfies AttachmentInfo[],
          body: body.text,
          timeZone: this.opts.timeZone,
          internalDate: this.fmtDate(msg.internalDate),
          bodyTruncated: body.truncated || downloadLimited,
          downloadLimited,
          nextStartChar: body.truncated ? start + maxChars : null,
          bodyStatus: !plan.textPart ? 'unsupported' : !text ? 'empty' : 'available',
        };
      } finally {
        lock.release();
      }
    });
  }

  // ── 정리 (휴지통·이동·플래그) ─────────────────────────────────

  async moveToTrash(input: Target) {
    this.requireWrite(true);
    if (input.uids.length !== 1) throw new MailError('여러 메일은 preview_trash_by_search로 확인하세요.');
    return this.pool.write(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const trash = await this.trashPath(client);
      if (folder === trash) throw new MailError('이미 휴지통에 있는 메일이에요.');
      return this.moveUids(client, folder, trash, input);
    });
  }

  async moveMessages(input: Target & { destination: string }) {
    this.requireWrite();
    return this.pool.write(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const dest = await this.resolveFolder(client, input.destination);
      const list = await this.folders(client);
      if (
        this.accessMode !== 'full' &&
        (folder === this.opts.trashFolder || list.some((f) => f.path === folder && roleOf(f) === 'trash'))
      )
        throw new MailError('휴지통 복구는 full 권한이 필요해요.', 'FORBIDDEN');
      if (dest === this.opts.trashFolder || list.some((f) => f.path === dest && roleOf(f) === 'trash'))
        throw new MailError('휴지통은 전용 도구로만 이동할 수 있어요.', 'TRASH_POLICY');
      return this.moveUids(client, folder, dest, input);
    });
  }

  async trashBySearch(
    criteria: SearchCriteria,
    opts: {
      dryRun?: boolean;
      expectedCount?: number;
      sampleSize?: number;
      previewToken?: string;
      signal?: AbortSignal;
      allowPreviewToken?: boolean;
    } = {},
  ) {
    const dry = opts.dryRun ?? true;
    if (!dry) this.requireWrite(true);
    if (criteria.selectedUids && (!criteria.folder || !criteria.uidValidity))
      throw new MailError('선택한 메일의 원래 folder와 uidValidity를 함께 입력하세요.');
    if (!hasAnyCriteria(criteria)) throw new MailError('검색 조건이 하나 이상 필요해요.');
    const execute = async (client: ImapLike) => {
      const folder = await this.resolveFolder(client, criteria.folder);
      const trash = await this.trashPath(client);
      if (folder === trash) throw new MailError('이미 휴지통에 있어요.');
      const lock = await client.getMailboxLock(folder);
      try {
        const generation = uidValidityOf(client);
        assertUidValidity(client, criteria.uidValidity);
        if (!generation) throw new MailError('폴더 식별 정보를 확인하지 못했어요.');
        const uids = (await this.searchUids(client, criteria)).sort((a, b) => b - a);
        const count = uids.length;
        const digest =
          count <= MAX_BULK ? fingerprint({ ...criteria, folder, uidValidity: generation }, generation, trash, uids) : '';
        if (dry) {
          const size = clampInt(opts.sampleSize ?? 10, 1, 50);
          const requested = uids.slice(0, size);
          if (count > size) requested.push(uids[count - 1]!);
          // 최신 예시와 가장 작은 UID를 한 번에 조회하고, 중간에 사라진 대상도 확인해요.
          const sample = await this.fetchSummaries(client, requested);
          if (sample.length !== requested.length || sample.some((item, i) => item.uid !== requested[i]))
            throw new MailError('조회 중 대상이 변경됐어요. 다시 미리보기 하세요.', 'PREVIEW_CHANGED');
          const oldest = count > size ? sample.pop() : undefined;
          const entireFolder = client.mailbox && 'exists' in client.mailbox && client.mailbox.exists === count && count > 0;
          const previewToken =
            opts.allowPreviewToken !== false && count && count <= MAX_BULK && this.accessMode === 'full'
              ? this.signer.sign('preview', { digest, jti: randomId(), exp: nowSeconds() + 300 })
              : undefined;
          return {
            dryRun: true as const,
            folder,
            trashFolder: trash,
            uidValidity: generation,
            matchCount: count,
            sample,
            oldest,
            entireFolder,
            previewToken,
            expiresIn: previewToken ? 300 : undefined,
            next: !count
              ? '일치하는 메일이 없어요.'
              : count > MAX_BULK
                ? '1만 개 이하로 조건을 좁혀 주세요.'
                : !previewToken
                  ? '휴지통 이동 권한이 꺼져 있어요.'
                  : (entireFolder ? '폴더 전체가 대상이에요. 전체 이동을 명시적으로 승인받으세요. ' : '') +
                    '폴더, 조건, 건수, 예시를 보여 주고 사용자 승인 후에만 trash_by_search에 같은 조건, expectedCount와 previewToken을 전달하세요.',
          };
        }
        const saved =
          opts.previewToken &&
          this.signer.verify<{ jti: string; digest: string; exp: number }>('preview', opts.previewToken);
        if (
          !saved ||
          saved.digest !== digest ||
          opts.expectedCount !== count ||
          !count ||
          count > MAX_BULK ||
          !this.previews.consume(saved.jti, saved.exp)
        )
          throw new MailError(
            '미리보기가 없거나 대상이 바뀌었어요. preview_trash_by_search로 다시 확인하세요.',
            'PREVIEW_REQUIRED',
          );
        return {
          dryRun: false as const,
          folder,
          trashFolder: trash,
          ...(await this.moveLocked(client, folder, trash, uids, [], opts.signal)),
        };
      } finally {
        lock.release();
      }
    };
    return dry ? this.pool.run(execute) : this.pool.write(execute);
  }

  async setFlags(input: Target & { read?: boolean; flagged?: boolean }) {
    this.requireWrite();
    if (input.read === undefined && input.flagged === undefined)
      throw new MailError('read 또는 flagged 중 하나는 지정해야 해요.');
    const uids = validateUids(input.uids);
    return this.pool.write(async (client) => {
      const folder = await this.resolveFolder(client, input.folder);
      const lock = await client.getMailboxLock(folder);
      try {
        if (!input.folder || !input.uidValidity) throw new MailError('원본 폴더와 uidValidity가 필요해요.');
        assertUidValidity(client, input.uidValidity);
        const existing = await this.existingUids(client, uids);
        const add: string[] = [],
          remove: string[] = [];
        if (input.read !== undefined) (input.read ? add : remove).push('\\Seen');
        if (input.flagged !== undefined) (input.flagged ? add : remove).push('\\Flagged');
        let updated = 0,
          unknown = 0;
        for (const part of chunk(existing, MOVE_BATCH)) {
          if (input.signal?.aborted) break;
          const range = compressUids(part);
          try {
            if (add.length && !(await client.messageFlagsAdd(range, add, { uid: true }))) throw Error();
            if (remove.length && !(await client.messageFlagsRemove(range, remove, { uid: true }))) throw Error();
            const flags = await client.fetchAll(range, { uid: true, flags: true }, { uid: true });
            const matches = flags.filter(
              (m) => m.flags && add.every((f) => m.flags!.has(f)) && remove.every((f) => !m.flags!.has(f)),
            );
            updated += matches.length;
            unknown = part.length - matches.length;
          } catch {
            unknown = part.length;
          }
          if (unknown) break;
        }
        return { folder, updated, ...outcome(uids.length, updated, unknown, diff(uids, existing)) };
      } finally {
        lock.release();
      }
    });
  }

  async undoMove(operationId: string, signal?: AbortSignal) {
    this.requireWrite();
    const rec = this.receipts.take(operationId);
    if (!rec) throw new MailError('복구 기록이 만료됐거나 이미 사용됐어요. 폴더를 확인하세요.', 'UNDO_UNAVAILABLE');
    return this.pool.write(async (client) => {
      const original = await client.status(rec.from, { uidValidity: true });
      if (!original || !original.uidValidity || String(original.uidValidity) !== rec.fromValidity)
        throw new MailError('원래 폴더가 변경되어 복구를 중단했어요.');
      return this.moveUids(
        client,
        rec.to,
        rec.from,
        { folder: rec.to, uids: rec.uids, uidValidity: rec.toValidity, signal },
        true,
      );
    });
  }

  private async moveUids(client: ImapLike, from: string, to: string, input: Target, undo = false) {
    if (from === to) throw new MailError('같은 폴더로는 옮길 수 없어요.');
    const uids = validateUids(input.uids);
    const lock = await client.getMailboxLock(from);
    try {
      if (!input.folder || !input.uidValidity) throw new MailError('원본 폴더와 uidValidity가 필요해요.');
      assertUidValidity(client, input.uidValidity);
      const existing = await this.existingUids(client, uids);
      if (undo && existing.length !== uids.length) throw new MailError('옮긴 메일 중 일부가 없어 복구를 중단했어요.');
      return { from, to, ...(await this.moveLocked(client, from, to, existing, diff(uids, existing), input.signal, undo)) };
    } finally {
      lock.release();
    }
  }

  private async moveLocked(
    client: ImapLike,
    from: string,
    to: string,
    uids: number[],
    missing: number[],
    signal?: AbortSignal,
    undo = false,
  ) {
    if (!client.capabilities.has('MOVE') && !client.capabilities.has('UIDPLUS'))
      throw new MailError('선택한 메일만 안전하게 이동할 수 있는 서버 기능이 없어요.', 'MOVE_UNSUPPORTED');
    const fromValidity = uidValidityOf(client)!;
    let moved = 0,
      unknown = 0,
      toValidity = '';
    const mapped: number[] = [];
    for (const part of chunk(uids, MOVE_BATCH)) {
      if (signal?.aborted) break;
      try {
        const result = await client.messageMove(compressUids(part), to, { uid: true });
        if (!result || !result.uidMap) {
          unknown = part.length;
          break;
        }
        const epoch = String(result.uidValidity ?? '');
        if (mapped.length && toValidity !== epoch) {
          unknown = part.length;
          break;
        }
        toValidity = epoch;
        for (const uid of part) {
          const dest = result.uidMap.get(uid);
          if (dest) {
            mapped.push(dest);
            moved++;
          } else unknown++;
        }
        if (unknown) break;
      } catch {
        unknown = part.length;
        break;
      }
    }
    const canUndo = !undo && !!toValidity && !!fromValidity && moved > 0 && new Set(mapped).size === moved;
    const id = canUndo ? this.receipts.add({ from, to, fromValidity, toValidity, uids: mapped }) : undefined;
    return {
      moved,
      canUndo,
      undoExpiresIn: canUndo ? 900 : undefined,
      ...outcome(uids.length + missing.length, moved, unknown, missing, id),
    };
  }

  /** 실제로 존재하는 UID만 추려요 (없는 UID를 옮겼다고 잘못 보고하지 않도록) */
  private async existingUids(client: ImapLike, uids: number[]): Promise<number[]> {
    if (uids.length === 0) return [];
    const found = await client.search({ uid: compressUids(uids) }, { uid: true });
    if (!Array.isArray(found)) throw new MailError('대상 UID 확인에 실패했어요.', 'SEARCH_FAILED');
    const set = new Set(found);
    return uids.filter((u) => set.has(u));
  }
}

// ── 순수 함수들 (테스트하기 쉽게 분리) ──────────────────────────

export function buildSearchQuery(c: SearchCriteria): SearchObject {
  if (c.since && c.until && c.since > c.until) throw new MailError('시작일이 종료일보다 늦어요.');
  if ([c.folder, c.from, c.to, c.subject, c.text, c.body].some((v) => v !== undefined && !v.trim()))
    throw new MailError('빈 검색어는 사용할 수 없어요.');
  if (c.largerThanKb !== undefined && !(c.largerThanKb >= 1 / 1024))
    throw new MailError('최소 1바이트 이상의 조건을 지정하세요.');
  const q: SearchObject = {};
  if (c.selectedUids) q.uid = compressUids(validateUids(c.selectedUids));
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
  return client.mailbox && client.mailbox.uidValidity ? String(client.mailbox.uidValidity) : undefined;
}

function assertUidValidity(client: ImapLike, expected?: string) {
  if (expected === undefined) return;
  const actual = uidValidityOf(client);
  if (actual !== expected) {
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
