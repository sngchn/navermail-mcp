import { ImapFlow } from 'imapflow';
import type { ImapConfig } from '../config.js';
import { ImapPool, type ImapLike } from './pool.js';
import { MailService } from './service.js';

export function createMailService(
  config: ImapConfig,
  auth?: { AUTH_SECRET: string; OAUTH_STATE_DIR?: string },
): { mail: MailService; pool: ImapPool } {
  const factory = (): ImapLike =>
    new ImapFlow({
      host: config.IMAP_HOST,
      port: config.IMAP_PORT,
      secure: config.IMAP_SECURE,
      auth: { user: config.NAVER_EMAIL, pass: config.NAVER_APP_PASSWORD },
      // 로그에 메일 내용이나 인증 정보가 남지 않도록 꺼 둬요
      logger: false,
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 5 * 60_000,
    }) as unknown as ImapLike;

  const pool = new ImapPool(factory, config.IMAP_IDLE_CLOSE_MS);
  const mail = new MailService(
    pool,
    { accessMode: config.MAIL_ACCESS_MODE, trashFolder: config.TRASH_FOLDER, timeZone: config.DISPLAY_TIMEZONE },
    auth
      ? { secret: JSON.stringify([auth.AUTH_SECRET, config.IMAP_HOST, config.NAVER_EMAIL]), stateDir: auth.OAUTH_STATE_DIR }
      : undefined,
  );
  return { mail, pool };
}
