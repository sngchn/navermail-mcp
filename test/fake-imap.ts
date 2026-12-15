import { Readable } from 'node:stream';
import type { MessageStructureObject } from 'imapflow';
import type { ImapLike } from '../src/mail/pool.js';

/** 실제 네이버 계정 없이 테스트하기 위한 메모리 IMAP 서버 흉내 */
export interface FakeMessage {
  from: { name?: string; address: string };
  to?: { name?: string; address: string }[];
  subject: string;
  date: Date;
  flags?: string[];
  size?: number;
  bodyStructure?: MessageStructureObject;
  parts?: Record<string, string>;
  headers?: string;
}

interface StoredMessage extends Omit<FakeMessage, 'flags'> {
  uid: number;
  flags: Set<string>;
}

interface Folder {
  path: string;
  specialUse?: string;
  uidValidity: bigint;
  nextUid: number;
  messages: Map<number, StoredMessage>;
}

export interface FakeState {
  folders: Map<string, Folder>;
  calls: Record<string, number>;
  connects: number;
  failAuth: boolean;
}

export function createFakeState(folderDefs: { path: string; specialUse?: string }[]): FakeState {
  const folders = new Map<string, Folder>();
  for (const f of folderDefs) {
    folders.set(f.path, { ...f, uidValidity: 1000n, nextUid: 1, messages: new Map() });
  }
  return { folders, calls: {}, connects: 0, failAuth: false };
}

export function addMessage(state: FakeState, path: string, msg: FakeMessage): number {
  const folder = state.folders.get(path)!;
  const uid = folder.nextUid++;
  folder.messages.set(uid, { ...msg, uid, flags: new Set(msg.flags ?? []) });
  return uid;
}

/** "1:3,7" 같은 UID 범위를 숫자 집합으로 */
function parseRange(range: string, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of range.split(',')) {
    const [a, b] = part.split(':');
    const start = a === '*' ? max : Number(a);
    const end = b === undefined ? start : b === '*' ? max : Number(b);
    for (let i = Math.min(start, end); i <= Math.max(start, end); i++) out.add(i);
  }
  return out;
}

const textOf = (m: StoredMessage) => `${m.subject}\n${Object.values(m.parts ?? {}).join('\n')}`;
const addrText = (a: { name?: string; address: string }) => `${a.name ?? ''} ${a.address}`.toLowerCase();

export class FakeImap {
  capabilities = new Map([
    ['MOVE', true],
    ['UIDPLUS', true],
  ]);
  async status(path: string) {
    return { uidValidity: this.state.folders.get(path)?.uidValidity };
  }
  usable = false;
  mailbox: { path: string; uidValidity: bigint } | false = false;
  private handlers: Record<string, ((...args: unknown[]) => void)[]> = {};

  constructor(private readonly state: FakeState) {}

  private count(name: string) {
    this.state.calls[name] = (this.state.calls[name] ?? 0) + 1;
  }

  private current(): Folder {
    if (!this.mailbox) throw new Error('no mailbox selected');
    return this.state.folders.get(this.mailbox.path)!;
  }

  /** 테스트에서 연결이 끊긴 상황을 만들어요 */
  simulateDrop() {
    this.usable = false;
    this.mailbox = false;
    for (const h of this.handlers.close ?? []) h();
  }

  on(event: string, fn: (...args: unknown[]) => void) {
    (this.handlers[event] ??= []).push(fn);
    return this;
  }

  async connect() {
    this.count('connect');
    this.state.connects++;
    await new Promise((r) => setTimeout(r, 5));
    if (this.state.failAuth) {
      const err = new Error('Command failed') as Error & { authenticationFailed: boolean };
      err.authenticationFailed = true;
      throw err;
    }
    this.usable = true;
  }

  async logout() {
    this.count('logout');
    this.usable = false;
  }

  close() {
    this.usable = false;
  }

  async list(opts?: { statusQuery?: { messages?: boolean; unseen?: boolean } }) {
    this.count('list');
    return [...this.state.folders.values()].map((f) => ({
      path: f.path,
      pathAsListed: f.path,
      name: f.path.split('/').pop()!,
      delimiter: '/',
      parent: [],
      parentPath: '',
      flags: new Set<string>(),
      specialUse: f.specialUse,
      listed: true,
      subscribed: true,
      status: opts?.statusQuery
        ? {
            path: f.path,
            messages: f.messages.size,
            unseen: [...f.messages.values()].filter((m) => !m.flags.has('\\Seen')).length,
          }
        : undefined,
    }));
  }

  async getMailboxLock(path: string) {
    this.count('lock');
    const folder = this.state.folders.get(path);
    if (!folder) throw new Error(`Mailbox doesn't exist: ${path}`);
    if (!this.mailbox || this.mailbox.path !== path) {
      this.count('select');
      this.mailbox = { path, uidValidity: folder.uidValidity };
    }
    return { path, release: () => undefined };
  }

  async search(q: Record<string, unknown>) {
    this.count('search');
    const folder = this.current();
    const max = Math.max(0, ...folder.messages.keys());
    const uidSet = typeof q.uid === 'string' ? parseRange(q.uid, max) : null;
    return [...folder.messages.values()]
      .filter((m) => {
        if (uidSet && !uidSet.has(m.uid)) return false;
        if (typeof q.from === 'string' && !addrText(m.from).includes(q.from.toLowerCase())) return false;
        if (typeof q.subject === 'string' && !m.subject.toLowerCase().includes(q.subject.toLowerCase())) return false;
        if (typeof q.text === 'string' && !textOf(m).toLowerCase().includes(q.text.toLowerCase())) return false;
        if (typeof q.seen === 'boolean' && m.flags.has('\\Seen') !== q.seen) return false;
        if (typeof q.flagged === 'boolean' && m.flags.has('\\Flagged') !== q.flagged) return false;
        if (q.since instanceof Date && m.date < q.since) return false;
        if (q.before instanceof Date && m.date >= q.before) return false;
        if (typeof q.larger === 'number' && (m.size ?? 0) <= q.larger) return false;
        return true;
      })
      .map((m) => m.uid);
  }

  private toFetch(m: StoredMessage) {
    return {
      seq: m.uid,
      uid: m.uid,
      flags: new Set(m.flags),
      envelope: {
        date: m.date,
        subject: m.subject,
        from: [m.from],
        to: m.to ?? [],
        cc: [],
        replyTo: [],
        messageId: `<${m.uid}@fake>`,
      },
      internalDate: m.date,
      size: m.size ?? 1000,
      bodyStructure: m.bodyStructure ?? { type: 'text/plain', size: 10 },
      headers: m.headers ? Buffer.from(m.headers) : Buffer.alloc(0),
    };
  }

  async fetchAll(range: string) {
    this.count('fetch');
    const folder = this.current();
    const set = parseRange(range, Math.max(0, ...folder.messages.keys()));
    return [...folder.messages.values()].filter((m) => set.has(m.uid)).map((m) => this.toFetch(m));
  }

  async fetchOne(uid: string) {
    this.count('fetchOne');
    const m = this.current().messages.get(Number(uid));
    return m ? this.toFetch(m) : false;
  }

  async download(uid: string, part: string) {
    this.count('download');
    const m = this.current().messages.get(Number(uid));
    const text = m?.parts?.[part];
    if (text === undefined) return {};
    return { meta: { contentType: 'text/plain' }, content: Readable.from([Buffer.from(text)]) };
  }

  async messageMove(range: string, dest: string) {
    this.count('move');
    const from = this.current();
    const to = this.state.folders.get(dest);
    if (!to) return false;
    const set = parseRange(range, Math.max(0, ...from.messages.keys()));
    const uidMap = new Map<number, number>();
    for (const uid of set) {
      const m = from.messages.get(uid);
      if (!m) continue;
      from.messages.delete(uid);
      const newUid = to.nextUid++;
      to.messages.set(newUid, { ...m, uid: newUid });
      uidMap.set(uid, newUid);
    }
    return { path: from.path, destination: dest, uidValidity: to.uidValidity, uidMap };
  }

  async messageFlagsAdd(range: string, flags: string[]) {
    this.count('store');
    const folder = this.current();
    for (const uid of parseRange(range, Math.max(0, ...folder.messages.keys()))) {
      const m = folder.messages.get(uid);
      if (m) for (const f of flags) m.flags.add(f);
    }
    return true;
  }

  async messageFlagsRemove(range: string, flags: string[]) {
    this.count('store');
    const folder = this.current();
    for (const uid of parseRange(range, Math.max(0, ...folder.messages.keys()))) {
      const m = folder.messages.get(uid);
      if (m) for (const f of flags) m.flags.delete(f);
    }
    return true;
  }
}

export const asImap = (f: FakeImap) => f as unknown as ImapLike;

/** 네이버처럼 한글 폴더 이름을 쓰고 SPECIAL-USE는 없는 메일함 */
export function naverLikeState() {
  return createFakeState([
    { path: 'INBOX' },
    { path: '보낸메일함' },
    { path: '휴지통' },
    { path: '스팸메일함' },
    { path: '영수증' },
  ]);
}
