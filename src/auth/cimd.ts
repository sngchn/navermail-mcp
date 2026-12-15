import { get } from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Client ID Metadata Document (CIMD) 지원.
 * client_id가 https URL이면, 그 주소의 JSON 문서를 받아 클라이언트 정보로 써요.
 * 아무나 서버가 임의의 주소로 요청하게 만들 수 있으니(SSRF) 사설망 주소는 막아요.
 */
export interface ClientMetadata {
  client_id: string;
  client_name?: string;
  redirect_uris: string[];
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;
const CACHE_MS = 10 * 60_000;

/**
 * 잘 알려진 클라이언트의 메타데이터 사본.
 * 클라이언트 쪽 CDN이 서버의 요청을 막아도(봇 차단 등) 연결이 되도록, 받아오기에 실패했을 때만 써요.
 */
const KNOWN_CLIENTS: Record<string, ClientMetadata> = {
  'https://claude.ai/oauth/mcp-oauth-client-metadata': {
    client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    client_name: 'Claude',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
  },
};

export function isCimdClientId(clientId: string): boolean {
  if (!clientId.startsWith('https://')) return false;
  try {
    const u = new URL(clientId);
    return u.pathname !== '/' && !u.hash && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isIP(v6.slice(7)) !== 4 || isPrivateAddress(v6.slice(7));
  return isIP(ip) !== 6 || !/^[23]/.test(v6) || v6.startsWith('2001:db8:');
}

export class CimdResolver {
  private readonly cache = new Map<string, { at: number; meta: ClientMetadata }>();

  constructor(
    private readonly fetcher?: Fetcher,
    private readonly resolveHost: (host: string) => Promise<string[]> = async (h) =>
      (await lookup(h, { all: true })).map((r) => r.address),
  ) {}

  async resolve(clientId: string): Promise<ClientMetadata> {
    if (!isCimdClientId(clientId)) throw new Error('client_id 형식 오류');
    const hit = this.cache.get(clientId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.meta;

    try {
      const meta = await this.fetchMetadata(clientId);
      if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(clientId, { at: Date.now(), meta });
      return meta;
    } catch (err) {
      const known = KNOWN_CLIENTS[clientId];
      if (known) {
        // 클라이언트 쪽 CDN이 서버 요청을 막는 건 흔해서(403) 오류가 아니라 안내로 남기고, 한동안 다시 묻지 않아요
        console.log(
          `[cimd] ${known.client_name ?? clientId} 메타데이터를 직접 받지 못해 내장 사본을 써요. 연결에는 문제없어요.`,
        );
        if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(clientId, { at: Date.now(), meta: known });
        return known;
      }
      throw err;
    }
  }

  private async fetchMetadata(clientId: string): Promise<ClientMetadata> {
    const url = new URL(clientId);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.port || isIP(host) || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new Error('client_id 주소가 허용되지 않아요');
    }
    const addresses = await this.resolveHost(host);
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
      throw new Error('client_id 주소가 사설망을 가리켜요');
    }

    const headers = { accept: 'application/json', 'user-agent': 'navermail-mcp (+https://github.com/sngchn/navermail-mcp)' };
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let text: string;
    if (this.fetcher) {
      const res = await this.fetcher(clientId, { headers, signal, redirect: 'error' });
      if (!res.ok) throw new Error('client metadata 요청 실패');
      text = await readLimited(res, MAX_BYTES);
    } else {
      // Connect only to a checked address. Keep TLS SNI and certificate verification on the original host.
      const ip = addresses.find((a) => isIP(a) === 4) ?? addresses[0]!;
      text = await new Promise<string>((resolve, reject) => {
        get(
          {
            hostname: ip,
            servername: host,
            agent: false,
            headers: { ...headers, host },
            path: url.pathname + url.search,
            signal,
          },
          (res) => {
            if (res.statusCode !== 200) {
              res.destroy();
              reject(new Error('client metadata 요청 실패'));
              return;
            }
            const chunks: Buffer[] = [];
            let bytes = 0;
            res.on('error', reject);
            res.on('data', (chunk: Buffer) => {
              bytes += chunk.length;
              if (bytes > MAX_BYTES) res.destroy(new Error('client metadata 크기 초과'));
              else chunks.push(chunk);
            });
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          },
        ).on('error', reject);
      });
    }
    const doc = JSON.parse(text) as Partial<ClientMetadata>;

    if (doc.client_id !== clientId) throw new Error('client metadata의 client_id가 주소와 달라요');
    if (
      !Array.isArray(doc.redirect_uris) ||
      doc.redirect_uris.length === 0 ||
      !doc.redirect_uris.every((r) => typeof r === 'string')
    ) {
      throw new Error('client metadata에 redirect_uris가 없어요');
    }
    return {
      client_id: doc.client_id,
      client_name: typeof doc.client_name === 'string' ? doc.client_name.slice(0, 100) : undefined,
      redirect_uris: doc.redirect_uris,
    };
  }
}

async function readLimited(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error('client metadata가 너무 커요');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
