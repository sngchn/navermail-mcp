import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appConfig, claudeConfigFile, localFile, personalDir, savePrivate } from './personal.js';
import { SERVER_INFO } from '../mcp/server.js';

const launcher = join(personalDir, 'stdio.mjs');
export const launch = { command: process.execPath, args: [launcher, '--personal'] };

export function activate() {
  const entry = './v' + SERVER_INFO.version + '/dist/stdio.js';
  if (!existsSync(join(personalDir, entry))) throw Error('missing entry');
  const code = 'import ' + JSON.stringify(entry) + ';\n';
  if (existsSync(launcher) && readFileSync(launcher, 'utf8') === code) return false;
  savePrivate(launcher, code);
  return true;
}

// Only migrate the exact two legacy paths produced by our Desktop installer.
export function updateLocal() {
  if (!existsSync(localFile)) {
    console.error('로컬 설정이 없습니다. 처음 설치할 때는 --update를 빼고 실행하세요. Fly.io는 deploy를 사용하세요.');
    process.exitCode = 1;
    return;
  }
  const changed = activate();
  const file = claudeConfigFile();
  let migrated = false;
  if (file && existsSync(file)) {
    try {
      const change = appConfig(file, launch);
      const prior = change.current;
      if (
        prior &&
        typeof prior === 'object' &&
        'args' in prior &&
        Array.isArray(prior.args) &&
        prior.args.length === 2 &&
        prior.args[1] === '--personal' &&
        'command' in prior &&
        typeof prior.command === 'string' &&
        Object.keys(prior).length === 2 &&
        ['0.3.0', '0.3.1'].some(
          (v) => prior.args instanceof Array && prior.args[0] === join(personalDir, 'v' + v, 'dist', 'stdio.js'),
        )
      ) {
        const backup = change.save();
        console.log('기존 Claude Desktop 설정 백업 ' + backup);
        migrated = true;
      }
    } catch {
      console.error('Claude Desktop 설정을 자동으로 확인하지 못했습니다. 앱 등록을 다시 진행하세요.');
      process.exitCode = 1;
    }
  }
  console.log(
    '로컬 서버 v' +
      SERVER_INFO.version +
      (changed || migrated ? ' 적용 완료. AI 앱을 완전히 종료하고 다시 여세요.' : ' 사용 중입니다.'),
  );
  if (changed)
    console.log('v0.3.0 또는 v0.3.1에서 수동 등록한 앱은 실행 경로를 한 번 변경하세요.\n' + JSON.stringify(launch));
}
