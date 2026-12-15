import { mkdirSync, openSync, closeSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * 서버 재시작에도 살아남는 무상태(stateless) 서명 토큰.
 * DB 없이 client_id, 인가 코드, access/refresh 토큰을 모두 HMAC으로 서명해 발급해요.
 * 토큰 종류마다 키를 따로 파생해서, 한 종류의 토큰을 다른 용도로 재사용할 수 없어요.
 */
export type TokenKind = 'client' | 'code' | 'access' | 'refresh' | 'preview';

export interface TokenPayload {
  /** 만료 시각 (epoch seconds). 없으면 만료 없음 */
  exp?: number;
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64url');

export class TokenSigner {
  private readonly keys: Record<TokenKind, Buffer>;

  constructor(secret: string) {
    const ikm = Buffer.from(secret, 'utf8');
    const derive = (kind: TokenKind) =>
      Buffer.from(hkdfSync('sha256', ikm, Buffer.from('naver-mail-mcp'), Buffer.from(`token:${kind}`), 32));
    this.keys = {
      client: derive('client'),
      code: derive('code'),
      access: derive('access'),
      refresh: derive('refresh'),
      preview: derive('preview'),
    };
  }

  sign<T extends TokenPayload>(kind: TokenKind, payload: T): string {
    const body = b64url(JSON.stringify(payload));
    const sig = createHmac('sha256', this.keys[kind]).update(body).digest('base64url');
    // 사람이 봤을 때 종류를 알 수 있게 접두사를 붙여요 (보안에는 영향 없음)
    return `nm_${kind[0]}.${body}.${sig}`;
  }

  /** 서명과 만료를 검증해요. 실패하면 null */
  verify<T extends TokenPayload = TokenPayload>(kind: TokenKind, token: string, nowSec = nowSeconds()): T | null {
    if (typeof token !== 'string' || token.length > 4096) return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== `nm_${kind[0]}`) return null;
    const [, body, sig] = parts as [string, string, string];
    const expected = createHmac('sha256', this.keys[kind]).update(body).digest();
    let given: Buffer;
    try {
      given = Buffer.from(sig, 'base64url');
    } catch {
      return null;
    }
    if (given.toString('base64url') !== sig || given.length !== expected.length || !timingSafeEqual(given, expected))
      return null;
    let payload: T;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
    } catch {
      return null;
    }
    if (typeof payload !== 'object' || payload === null) return null;
    if (typeof payload.exp === 'number' && payload.exp <= nowSec) return null;
    return payload;
  }
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);

export const randomId = (bytes = 16) => randomBytes(bytes).toString('base64url');

/** PKCE S256: BASE64URL(SHA256(verifier)) */
export const pkceS256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** 길이가 달라도 시간이 새지 않는 문자열 비교 */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * 한 번만 쓸 수 있는 값(인가 코드, 회전된 refresh 토큰)의 사용 기록.
 * 만료 시각이 지나면 자동으로 지워서 메모리가 무한히 늘지 않아요.
 */
export class OneTimeRegistry {
  constructor(private directory?: string) {
    if (directory) mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  private lastSweep = 0;
  private readonly used = new Map<string, number>();

  /** 처음 쓰는 값이면 true, 이미 쓴 값이면 false */
  consume(id: string, expSec: number, nowSec = nowSeconds()): boolean {
    this.sweep(nowSec);
    if (this.used.has(id)) return false;
    if (this.directory) {
      // Never persist tokens. Exclusive creation also serializes local worker processes.
      if (nowSec - this.lastSweep > 300) {
        this.lastSweep = nowSec;
        for (const name of readdirSync(this.directory)) {
          const match = /^used-(\d+)-[a-f0-9]{64}$/.exec(name);
          if (match && Number(match[1]) < nowSec)
            try {
              unlinkSync(join(this.directory, name));
            } catch {
              /* another worker may have removed it */
            }
        }
      }
      const file = join(this.directory, 'used-' + expSec + '-' + createHash('sha256').update(id).digest('hex'));
      try {
        closeSync(openSync(file, 'wx', 0o600));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw err;
      }
    }
    this.used.set(id, expSec);
    return true;
  }

  has(id: string): boolean {
    return this.used.has(id);
  }

  private sweep(nowSec: number) {
    if (this.used.size < 256) return;
    for (const [id, exp] of this.used) if (exp < nowSec) this.used.delete(id);
  }
}
