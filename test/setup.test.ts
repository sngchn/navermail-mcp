import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDotEnv } from '../src/env.js';
import {
  checkOwnerPassword,
  formatValue,
  isValidFlyAppName,
  mask,
  namesFromFlyJson,
  normalizeAppPassword,
  normalizeEmail,
  parseEnv,
  pickExistingApp,
  readFlyAppName,
  secretsPayload,
  suggestAppName,
  updateEnv,
} from '../src/setup/envfile.js';

describe('설정 안내: .env 읽고 쓰기', () => {
  it('주석·따옴표·export를 처리해서 읽어요', () => {
    const env = parseEnv('# 주석\nA=1\nexport B="x # y"\nC=a #뒤는 주석\n# D=꺼진값\nE=\n');
    expect(Object.fromEntries(env)).toEqual({ A: '1', B: 'x # y', C: 'a', E: '' });
  });

  it('주석과 순서를 지키면서 값만 바꾸고, 주석 처리된 예시는 풀어 줘요', () => {
    const before = '# 메일\nNAVER_EMAIL=old@naver.com\nNAVER_APP_PASSWORD=\n# TRASH_FOLDER=휴지통\n';
    const after = updateEnv(before, {
      NAVER_EMAIL: 'me@naver.com',
      NAVER_APP_PASSWORD: 'ABCD1234',
      TRASH_FOLDER: '휴지통',
      FLY_APP: 'me-naver-mail',
      OWNER_PASSWORD: undefined,
    });
    expect(after).toBe(
      '# 메일\nNAVER_EMAIL=me@naver.com\nNAVER_APP_PASSWORD=ABCD1234\nTRASH_FOLDER=휴지통\nFLY_APP=me-naver-mail\n',
    );
  });

  it('쓴 값을 다시 읽으면 그대로 나와요', () => {
    const values = { A: 'p@ss #word', B: 'has "quote"', C: ' lead', D: 'abc+/==' };
    const parsed = parseEnv(updateEnv('', values));
    expect(Object.fromEntries(parsed)).toEqual(values);
  });

  it('줄바꿈이 든 값은 거부해요', () => {
    expect(() => formatValue('a\nb')).toThrow();
    expect(() => updateEnv('', { A: 'x\nEVIL=1' })).toThrow();
    expect(() => secretsPayload({ A: 'x\nEVIL=1' })).toThrow();
  });

  it('Fly용 내용은 따옴표 없이, 빈 값은 빼고 만들어요', () => {
    expect(secretsPayload({ A: 'p #w', B: '', C: undefined, D: 'x=y' })).toBe('A=p #w\nD=x=y\n');
  });
});

describe('설정 안내: 입력값 다듬기', () => {
  it('아이디만 넣으면 @naver.com을 붙여요', () => {
    expect(normalizeEmail(' MyID ')).toBe('myid@naver.com');
    expect(normalizeEmail('me@Naver.com')).toBe('me@naver.com');
  });

  it('애플리케이션 비밀번호의 공백을 지워요', () => {
    expect(normalizeAppPassword('ABCD EFGH 1234\n')).toBe('ABCDEFGH1234');
  });

  it('연결 비밀번호는 10자 이상, 앱 비밀번호와 달라야 해요', () => {
    expect(checkOwnerPassword('short')).not.toBeNull();
    expect(checkOwnerPassword('ABCDEFGH1234', 'ABCDEFGH1234')).not.toBeNull();
    expect(checkOwnerPassword('0123456789', 'ABCDEFGH1234')).toBeNull();
  });

  it('Fly 앱 이름 규칙을 확인하고 후보를 만들어요', () => {
    expect(isValidFlyAppName('my-naver-mail')).toBe(true);
    expect(isValidFlyAppName('My_App')).toBe(false);
    expect(isValidFlyAppName('-bad')).toBe(false);
    expect(suggestAppName('my.id_99@naver.com')).toBe('my-id-99-naver-mail');
  });

  it('fly.toml과 flyctl JSON에서 이름을 읽어요', () => {
    expect(readFlyAppName('# x\napp = "abc-mail"\n')).toBe('abc-mail');
    expect(namesFromFlyJson('[{"Name":"a"},{"name":"b"},{"x":1}]')).toEqual(['a', 'b']);
    expect(namesFromFlyJson('not json')).toEqual([]);
    expect(pickExistingApp(['blog', 'me-naver-mail'])).toBe('me-naver-mail');
    expect(pickExistingApp(['a-mail', 'b-naver'])).toBeUndefined();
  });

  it('요약에서는 값을 가려서 보여줘요', () => {
    expect(mask('ABCDEFGH1234')).toBe('AB********** (12자)');
    expect(mask('abc')).toBe('****');
    expect(mask(undefined)).toBe('(비어 있음)');
  });
});

describe('.env 자동 읽기', () => {
  it('파일 값을 넣되, 이미 있는 환경 변수는 덮어쓰지 않아요', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nm-'));
    const file = join(dir, '.env');
    writeFileSync(file, 'NM_TEST_A=fromfile\nNM_TEST_B=fromfile\n');
    process.env.NM_TEST_A = 'fromenv';
    expect(loadDotEnv(file)).toBe(true);
    expect(process.env.NM_TEST_A).toBe('fromenv');
    expect(process.env.NM_TEST_B).toBe('fromfile');
    expect(loadDotEnv(join(dir, 'none'))).toBe(false);
  });
});
