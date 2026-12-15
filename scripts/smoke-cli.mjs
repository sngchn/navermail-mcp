import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const home = mkdtempSync(join(tmpdir(), 'naver test '));
const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, npm_config_cache: join(home, 'cache') };
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const root = join(home, '.config', 'navermail-mcp', 'v' + version);
try {
  const extract = spawnSync('tar', ['-xzf', 'release/mcp.tgz', '-C', home]);
  assert.equal(extract.status, 0);
  const cli = join(home, 'package', 'cli.mjs');
  const run = (args, input = '') =>
    spawnSync(process.execPath, args, { cwd: home, env, encoding: 'utf8', input, timeout: 90000 });
  const check = run([cli, 'check']);
  assert.match(check.stdout + check.stderr, /저장된 계정이 없습니다/);
  const fixture = join(root, 'fixture.mjs');
  writeFileSync(
    fixture,
    `
 import {ImapFlow} from 'imapflow';
 Object.defineProperty(process, 'platform', {value:'darwin'});
 Object.assign(ImapFlow.prototype,{
   connect:async()=>{},mailboxOpen:async()=>({exists:1}),
   fetchOne:async()=>({envelope:{subject:'설치 확인'}}),close:()=>{}
 });`,
  );
  const dir = join(home, 'Library', 'Application Support', 'Claude');
  mkdirSync(dir, {recursive:true});
  const config = join(dir, 'claude_desktop_config.json');
  writeFileSync(config, '{"mcpServers":{"existing":{}}}');
  const setup = run(['--import', pathToFileURL(fixture).href, cli], '1\ndummy\nexampleonly\n\ny\n');
  assert.equal(setup.status, 0, setup.stderr + setup.stdout);
  assert.match(setup.stdout + setup.stderr, /설치 확인/);
  const json = readFileSync(config, 'utf8');
  assert.doesNotMatch(json + setup.stdout + setup.stderr, /exampleonly/);
  const { mcpServers } = JSON.parse(json);
  assert.deepEqual(mcpServers.existing, {});
  rmSync(join(home, 'package'), { recursive: true });
  rmSync(env.npm_config_cache, { recursive: true, force: true });
  const client = new Client({ name: 'install-test', version });
  try {
    await client.connect(new StdioClientTransport({ ...mcpServers['naver-mail'], env, cwd: home }));
    assert.equal((await client.listTools()).tools.length, 4);
  } finally {
    await client.close();
  }
  console.log('Packaged setup, first subject, Claude Desktop registration and independent stdio restart passed.');
} finally {
  rmSync(home, { recursive: true, force: true });
}
