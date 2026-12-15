import { test, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { serve } from '@hono/node-server';
import { once } from 'node:events';
import { createApp } from '../src/http/app.js';
import { MailService } from '../src/mail/service.js';
import { ImapPool } from '../src/mail/pool.js';
import { loadHttpConfig } from '../src/config.js';
import { FakeImap, asImap, naverLikeState, addMessage } from './fake-imap.js';

const info = { name: 'navermail-test', version: '1' };
test('stdio 자식 프로세스에서 읽기 전용 도구를 발견해요', async () => {
  const c = new Client(info);
  try {
    await c.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'src/stdio.ts'],
        env: { NAVER_EMAIL: 'dummy@example.org', NAVER_APP_PASSWORD: 'dummy', MAIL_ACCESS_MODE: 'readonly' },
      }),
    );
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'list_folders',
      'preview_trash_by_search',
      'read_email',
      'search_emails',
    ]);
  } finally {
    await c.close();
  }
});

test('실제 HTTP 전송으로 도구와 구조화 응답을 읽어요', async () => {
  const token = 't'.repeat(48);
  const config = loadHttpConfig({
    PUBLIC_URL: 'https://mail.example.org',
    AUTH_SECRET: 'a'.repeat(48),
    OWNER_PASSWORD: 'example-only',
    MCP_STATIC_TOKEN: token,
  });
  const state = naverLikeState();
  addMessage(state, 'INBOX', { date: new Date(), subject: '가상 메일', from: { address: 'test@example.org' } });
  const pool = new ImapPool(() => asImap(new FakeImap(state)), 0);
  const app = createApp({ config, mail: new MailService(pool) });
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch });
  const c = new Client(info);
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error();
    await c.connect(
      new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + addr.port + '/mcp'), {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    );
    expect((await c.listTools()).tools).toHaveLength(4);
    const result = await c.callTool({ name: 'search_emails', arguments: { subject: '가상' } });
    expect(result.structuredContent).toMatchObject({ folder: 'INBOX', total: 1 });
  } finally {
    await c.close();
    server.close();
    await pool.close();
  }
});
