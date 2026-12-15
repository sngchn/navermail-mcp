import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const personalDir = join(homedir(), '.config', 'navermail-mcp');
export const localFile = join(personalDir, 'local.env');
export const remoteFile = join(personalDir, 'remote.env');

export function savePrivate(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function appFile(app: 'claude' | 'cursor', platform = process.platform) {
  if (app === 'cursor') return join(homedir(), '.cursor', 'mcp.json');
  if (platform === 'darwin')
    return join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (platform === 'win32' && process.env.APPDATA) return join(process.env.APPDATA, 'Claude', 'claude_desktop_config.json');
  return undefined;
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
export function appConfig(file: string, server: { command: string; args: string[] }) {
  if (existsSync(file) && !lstatSync(file).isFile()) throw Error('not a regular file');
  const raw = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const config: unknown = raw === undefined ? {} : JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (!record(config)) throw Error('invalid config');
  const servers = config.mcpServers === undefined ? {} : config.mcpServers;
  if (!record(servers)) throw Error('invalid servers');
  const updated = { ...config, mcpServers: { ...servers, 'naver-mail': server } };
  return {
    replacing: Object.hasOwn(servers, 'naver-mail'),
    save() {
      if ((existsSync(file) ? readFileSync(file, 'utf8') : undefined) !== raw) throw Error('config changed');
      const backup = raw === undefined ? undefined : file + '.' + Date.now() + '.bak';
      if (backup) savePrivate(backup, raw!);
      savePrivate(file, JSON.stringify(updated, null, 2) + '\n');
      return backup;
    },
  };
}
