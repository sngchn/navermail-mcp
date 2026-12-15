#!/usr/bin/env node
/**
 * 로컬 앱(Claude Desktop, Cursor, Claude Code 등)에서 서버 배포 없이 쓰는 stdio 진입점.
 * 내 컴퓨터에서만 실행되므로 OAuth가 필요 없어요.
 * stdout은 MCP 통신에 쓰이므로 로그는 stderr로만 남겨요.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadImapConfig } from './config.js';
import { loadDotEnv } from './env.js';
import { createMailService } from './mail/factory.js';
import { createMcpServer } from './mcp/server.js';

import { readFileSync } from 'node:fs';
import { parseEnv } from './setup/envfile.js';
import { localFile } from './setup/personal.js';

function config() {
  if (!process.argv.includes('--personal')) {
    loadDotEnv();
    return loadImapConfig();
  }
  const saved = parseEnv(readFileSync(localFile, 'utf8'));
  return loadImapConfig({
    NAVER_EMAIL: saved.get('NAVER_EMAIL'),
    NAVER_APP_PASSWORD: saved.get('NAVER_APP_PASSWORD'),
    MAIL_ACCESS_MODE: saved.get('MAIL_ACCESS_MODE'),
    DISPLAY_TIMEZONE: saved.get('DISPLAY_TIMEZONE'),
    TRASH_FOLDER: saved.get('TRASH_FOLDER'),
  });
}
const { mail, pool } = createMailService(config());
const server = createMcpServer(mail);
await server.connect(new StdioServerTransport());
console.error('naver-mail-mcp (stdio) 준비 완료');

const shutdown = async () => {
  await pool.close().catch(() => undefined);
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
