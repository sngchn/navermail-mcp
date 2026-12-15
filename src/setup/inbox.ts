import { ImapFlow } from 'imapflow';

// Check the newest envelope directly. Never download the body or search the full mailbox during setup.
export async function checkInbox(email: string, password: string) {
  const client = new ImapFlow({
    host: 'imap.naver.com',
    port: 993,
    secure: true,
    auth: { user: email, pass: password },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    const inbox = await client.mailboxOpen('INBOX', { readOnly: true });
    if (!inbox.exists) return { ok: true as const, count: 0 };
    const message = await client.fetchOne('*', { envelope: true });
    if (!message) return { ok: false as const, message: '최근 메일을 확인하지 못했습니다. 잠시 뒤 다시 시도하세요.' };
    const title = (message.envelope?.subject || '(제목 없음)').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 100);
    return { ok: true as const, count: inbox.exists, title };
  } catch (e) {
    const auth = (e as { authenticationFailed?: boolean }).authenticationFailed;
    return {
      ok: false as const,
      message: auth
        ? '로그인을 거절했습니다. 2단계 인증, IMAP 사용, 앱 비밀번호를 확인하세요.'
        : '메일을 조회하지 못했습니다. 인터넷 연결과 IMAP 사용 설정을 확인하세요.',
    };
  } finally {
    if (client.usable) await client.logout().catch(() => undefined);
    client.close();
  }
}
