import type { ImapFlow } from 'imapflow';

/** MailService가 쓰는 ImapFlow의 일부. 테스트에서는 이 모양의 가짜를 넣어요 */
export type ImapLike = Pick<
  ImapFlow,
  | 'usable'
  | 'capabilities'
  | 'status'
  | 'list'
  | 'getMailboxLock'
  | 'search'
  | 'fetchAll'
  | 'fetchOne'
  | 'download'
  | 'messageMove'
  | 'messageFlagsAdd'
  | 'messageFlagsRemove'
  | 'logout'
  | 'close'
  | 'on'
> & {
  connect(): Promise<void>;
  mailbox: ImapFlow['mailbox'];
};

export type ImapFactory = () => ImapLike;

export class MailAuthError extends Error {
  constructor() {
    super('네이버 IMAP 로그인에 실패했어요. 메일 주소, 애플리케이션 비밀번호, IMAP 사용 설정을 확인해 주세요.');
    this.name = 'MailAuthError';
  }
}

/**
 * IMAP 연결 하나를 계속 재사용해요.
 * - 매 요청마다 TLS 핸드셰이크와 LOGIN을 다시 하지 않아서 응답이 빨라요.
 * - 동시에 여러 요청이 와도 연결은 한 번만 만들어요 (connect 중복 제거).
 * - 연결이 끊기면 다음 요청에서 자동으로 다시 연결하고, 끊긴 연결 때문에 실패한 조회 작업은 한 번 재시도해요.
 * - 일정 시간 쓰지 않으면 연결을 닫아 서버 자원을 아껴요.
 */
export class ImapPool {
  private client: ImapLike | null = null;
  private connecting: Promise<ImapLike> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private active = 0;

  constructor(
    private readonly factory: ImapFactory,
    private readonly idleCloseMs = 10 * 60_000,
  ) {}

  async write<T>(fn: (client: ImapLike) => Promise<T>) {
    return this.run(fn, false);
  }

  async run<T>(fn: (client: ImapLike) => Promise<T>, retry = true): Promise<T> {
    this.active++;
    this.clearIdle();
    try {
      for (let attempt = 0; ; attempt++) {
        const client = await this.acquire();
        try {
          return await fn(client);
        } catch (err) {
          // 연결이 죽어서 실패한 경우에만 새 연결로 한 번 더 시도해요
          if (retry && attempt === 0 && !client.usable) {
            this.drop(client);
            continue;
          }
          throw err;
        }
      }
    } finally {
      this.active--;
      this.scheduleIdle();
    }
  }

  async close(): Promise<void> {
    this.clearIdle();
    const c = this.client;
    this.client = null;
    if (c?.usable) await c.logout().catch(() => c.close());
  }

  private async acquire(): Promise<ImapLike> {
    if (this.client?.usable) return this.client;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const client = this.factory();
      client.on('close', () => {
        if (this.client === client) this.client = null;
      });
      // error 이벤트를 듣지 않으면 프로세스가 죽을 수 있어요
      client.on('error', () => {
        if (this.client === client) this.client = null;
      });
      try {
        await client.connect();
      } catch (err) {
        if (isAuthFailure(err)) throw new MailAuthError();
        throw err;
      }
      this.client = client;
      return client;
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  private drop(client: ImapLike) {
    if (this.client === client) this.client = null;
    try {
      client.close();
    } catch {
      /* 이미 닫힘 */
    }
  }

  private clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private scheduleIdle() {
    if (this.active > 0 || this.idleCloseMs <= 0 || !this.client) return;
    this.idleTimer = setTimeout(() => void this.close(), this.idleCloseMs);
    this.idleTimer.unref();
  }
}

function isAuthFailure(err: unknown): boolean {
  const e = err as { authenticationFailed?: boolean; serverResponseCode?: string } | undefined;
  return Boolean(e?.authenticationFailed || e?.serverResponseCode === 'AUTHENTICATIONFAILED');
}
