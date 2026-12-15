import { serve } from '@hono/node-server';
import { loadHttpConfig, loadImapConfig } from './config.js';
import { loadDotEnv } from './env.js';
import { createApp } from './http/app.js';
import { createMailService } from './mail/factory.js';

loadDotEnv();
const imapConfig = loadImapConfig();
const httpConfig = loadHttpConfig();
const { mail, pool } = createMailService(imapConfig, httpConfig);
const app = createApp({ config: httpConfig, mail });

const server = serve({ fetch: app.fetch, port: httpConfig.PORT, hostname: httpConfig.HOST }, (info) => {
  console.log(`naver-mail-mcp 서버 시작: http://${info.address}:${info.port} (공개 주소 ${httpConfig.PUBLIC_URL}/mcp)`);
});

const shutdown = async () => {
  server.close();
  await pool.close().catch(() => undefined);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
