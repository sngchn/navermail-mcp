// CPU and serialization baseline for the fake mailbox. No real IMAP or account.
import { FakeImap, asImap, naverLikeState, addMessage } from '../test/fake-imap.js';
import { MailService } from '../src/mail/service.js';
import { ImapPool } from '../src/mail/pool.js';

for (const size of [100, 10_000, 100_000]) {
  const state = naverLikeState();
  const date = new Date('2026-01-01');
  for (let i = 0; i < size; i++)
    addMessage(state, 'INBOX', {
      subject: i % 100 ? 'newsletter' : 'invoice',
      from: { address: 'dummy@example.org' },
      date,
    });
  const pool = new ImapPool(() => asImap(new FakeImap(state)), 0);
  const mail = new MailService(pool);
  for (const subject of ['missing', 'invoice', '']) {
    const times: number[] = [];
    let bytes = 0;
    for (let i = 0; i < 31; i++) {
      const start = performance.now();
      const result = await mail.search(subject ? { subject } : {}, { limit: 20 });
      bytes = Buffer.byteLength(JSON.stringify(result));
      if (i) times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const percentile = (p: number) => Number(times[Math.ceil(times.length * p) - 1]!.toFixed(2));
    console.log(
      JSON.stringify({
        size,
        subject: subject || 'all',
        p50Ms: percentile(0.5),
        p95Ms: percentile(0.95),
        p99Ms: percentile(0.99),
        bytes,
        rssMB: Math.round(process.memoryUsage.rss() / 1048576),
      }),
    );
  }
  await pool.close();
}
