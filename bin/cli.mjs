#!/usr/bin/env node
// No install hooks. Copy only the versioned server to private storage, outside npx's disposable cache.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const source = fileURLToPath(new URL('./server/', import.meta.url));
const { version } = JSON.parse(readFileSync(join(source, 'manifest.json'), 'utf8'));
const home = join(homedir(), '.config', 'navermail-mcp');
const root = join(home, 'v' + version);
const args = process.argv.slice(2);
const command = args[0] ?? 'setup';
const help = `navermail-mcp ${version}
  setup     처음 연결하기 (기본값)
  check     저장한 로컬 계정에서 최근 메일 한 통 확인
  stdio     AI 앱용 서버 시작
  remote    Fly.io 설정 및 배포
  deploy    기존 Fly.io 앱에 코드만 다시 배포
  --update  설정을 유지하고 로컬 서버 업데이트
  --version 버전 확인`;

function install() {
  if (existsSync(join(root, '.ready'))) return;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const tmp = mkdtempSync(join(home, '.install-'));
  try {
    console.error('네이버 메일 연결에 필요한 파일을 준비합니다. 처음 한 번만 설치합니다.');
    cpSync(source, tmp, { recursive: true });
    for (const [from, to] of [
      ['manifest.json', 'package.json'],
      ['lock.json', 'package-lock.json'],
      ['env.example', '.env.example'],
    ])
      renameSync(join(tmp, from), join(tmp, to));
    writeFileSync(join(tmp, '.dockerignore'), '*\n!Dockerfile\n!package.json\n!package-lock.json\n!dist/\n!dist/**\n');
    const npm = process.env.npm_execpath;
    const useCli = npm && /npm-cli\.js$/.test(npm);
    const flags = ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
    const result = spawnSync(useCli ? process.execPath : 'npm', useCli ? [npm, ...flags] : flags, {
      cwd: tmp,
      stdio: ['ignore', 2, 2],
      shell: !useCli && process.platform === 'win32',
    });
    if (result.status !== 0) throw Error('install');
    writeFileSync(join(tmp, '.ready'), version);
    try {
      renameSync(tmp, root);
    } catch (err) {
      if (!existsSync(join(root, '.ready'))) throw err;
    }
  } finally {
    rmSync(tmp, { force: true, recursive: true });
  }
}

async function newerRelease() {
  const res = await fetch('https://api.github.com/repos/sngchn/navermail-mcp/releases/latest', {
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw Error('release');
  const { tag_name: tag } = await res.json();
  if (!/^v[0-9]+[.][0-9]+[.][0-9]+$/.test(tag)) throw Error('tag');
  const current = version.split('.').map(Number);
  const latest = tag.slice(1).split('.').map(Number);
  const index = latest.findIndex((n, i) => n !== current[i]);
  if (index < 0 || latest[index] < current[index]) return false;
  const url = 'https://github.com/sngchn/navermail-mcp/releases/download/' + tag + '/mcp.tgz';
  const npm = process.env.npm_execpath;
  const useCli = npm && /npm-cli[.]js$/.test(npm);
  const flags = ['exec', '--allow-remote=root', '--yes', '--', url, '--update'];
  const result = spawnSync(useCli ? process.execPath : 'npm', useCli ? [npm, ...flags] : flags, {
    stdio: 'inherit',
    shell: !useCli && process.platform === 'win32',
    env: { ...process.env, NAVER_MCP_UPDATE_TARGET: tag },
  });
  process.exitCode = result.status ?? 1;
  return true;
}

async function main() {
  if (command === '--version' || command === '-v') {
    console.log(version);
    return;
  }
  if (command === '--help' || command === '-h') {
    console.log(help);
    return;
  }
  if (!['setup', 'check', 'stdio', 'remote', 'deploy', '--update'].includes(command) || args.length > 1) {
    console.error(help);
    process.exitCode = 1;
    return;
  }
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (!((major === 22 && minor >= 12) || major === 24 || major >= 26)) {
    console.error('Node.js 24 설치 후 터미널을 다시 열어 주세요. https://nodejs.org/');
    process.exitCode = 1;
    return;
  }
  if (command === '--update') {
    const target = process.env.NAVER_MCP_UPDATE_TARGET;
    if (target && target !== 'v' + version) throw Error('version mismatch');
    try {
      if (!target && (await newerRelease())) return;
    } catch {
      console.error('최신 버전을 확인하지 못했습니다. 인터넷 연결을 확인한 뒤 잠시 후 다시 시도하세요.');
      process.exitCode = 1;
      return;
    }
  }
  try {
    install();
  } catch {
    console.error('설치하지 못했습니다. 네트워크 연결과 사용자 폴더 쓰기 권한을 확인한 뒤 다시 실행하세요.');
    process.exitCode = 1;
    return;
  }
  if (command === '--update') {
    const { updateLocal } = await import(pathToFileURL(join(root, 'dist/setup/update.js')).href);
    updateLocal();
    return;
  }
  const entry = command === 'stdio' ? 'stdio' : command === 'deploy' || command === 'remote' ? 'setup/index' : 'setup/quick';
  const file = join(root, 'dist', entry + '.js');
  process.argv = [process.execPath, file, '--personal', command === 'deploy' ? '--deploy' : command];
  await import(pathToFileURL(file).href);
}
main().catch(() => {
  console.error('실행하지 못했습니다. 설정을 확인하고 설치 명령을 다시 실행해 주세요.');
  process.exitCode = 1;
});
