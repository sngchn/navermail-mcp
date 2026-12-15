import { describe, expect, it } from 'vitest';
import { decodeEntities, htmlToText, planBody } from '../src/mail/body.js';
import { compressUids, makeDateFormatter, parseDay } from '../src/mail/format.js';
import { buildSearchQuery, hasAnyCriteria } from '../src/mail/service.js';
import { classifyRedirect, redirectMatches } from '../src/auth/redirects.js';
import { OneTimeRegistry, TokenSigner, pkceS256, safeEqual } from '../src/auth/tokens.js';
import { isCimdClientId, isPrivateAddress } from '../src/auth/cimd.js';
import { formActionSource } from '../src/auth/oauth.js';

describe('format', () => {
  it('UID 목록을 범위 문자열로 압축해요', () => {
    expect(compressUids([9, 1, 2, 3, 5, 8, 3])).toBe('1:3,5,8:9');
    expect(compressUids([42])).toBe('42');
    expect(compressUids([])).toBe('');
  });

  it('날짜를 UTC 자정으로 해석하고 잘못된 형식은 거부해요', () => {
    expect(parseDay('2026-12-15').toISOString()).toBe('2026-12-15T00:00:00.000Z');
    expect(parseDay('2026-12-31', 1).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(() => parseDay('12/15/2026')).toThrow();
  });

  it('지정한 시간대로 날짜를 보여줘요', () => {
    const fmt = makeDateFormatter('Asia/Seoul');
    expect(fmt(new Date('2026-12-15T04:05:00Z'))).toBe('2026-12-15 13:05');
  });
});

describe('buildSearchQuery', () => {
  it('until은 하루를 더한 BEFORE로 바꿔 그날을 포함해요', () => {
    const q = buildSearchQuery({ since: '2026-12-01', until: '2026-12-15', unread: true, from: '쿠팡' });
    expect(q.since).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(q.before).toEqual(new Date('2026-12-16T00:00:00Z'));
    expect(q.seen).toBe(false);
    expect(q.from).toBe('쿠팡');
  });

  it('조건이 없으면 전체 검색, 일괄 휴지통에서는 조건 없음을 막아요', () => {
    expect(buildSearchQuery({})).toEqual({ all: true });
    expect(hasAnyCriteria({ folder: 'INBOX' })).toBe(false);
    expect(() => hasAnyCriteria({ largerThanKb: 0 })).toThrow();
  });
});

describe('body', () => {
  it('multipart/alternative에서는 text/plain을 고르고 첨부파일을 따로 모아요', () => {
    const plan = planBody({
      type: 'multipart/mixed',
      childNodes: [
        {
          type: 'multipart/alternative',
          part: '1',
          childNodes: [
            { type: 'text/plain', part: '1.1', size: 100 },
            { type: 'text/html', part: '1.2', size: 300 },
          ],
        },
        {
          type: 'application/pdf',
          part: '2',
          size: 204800,
          disposition: 'attachment',
          dispositionParameters: { filename: '영수증.pdf' },
        },
      ],
    });
    expect(plan.textPart).toEqual({ part: '1.1', html: false });
    expect(plan.attachments).toEqual([{ part: '2', filename: '영수증.pdf', type: 'application/pdf', sizeKb: 200 }]);
  });

  it('HTML만 있으면 HTML을, 단일 파트 메일은 1번 파트를 써요', () => {
    expect(planBody({ type: 'multipart/alternative', childNodes: [{ type: 'text/html', part: '1' }] }).textPart).toEqual({
      part: '1',
      html: true,
    });
    expect(planBody({ type: 'text/plain' }).textPart).toEqual({ part: '1', html: false });
  });

  it('HTML을 읽기 좋은 텍스트로 바꿔요', () => {
    const html = `<html><head><style>p{}</style><title>x</title></head><body>
      <h1>주문 완료</h1><p>안녕하세요&nbsp;고객님,<br>주문이 <b>완료</b>됐어요 &amp; 감사합니다.</p>
      <ul><li>상품 A</li><li>상품 B</li></ul><script>alert(1)</script><!-- 숨김 --></body></html>`;
    const text = htmlToText(html);
    expect(text).toContain('주문 완료');
    expect(text).toContain('안녕하세요 고객님,\n주문이 완료됐어요 & 감사합니다.');
    expect(text).toContain('- 상품 A\n- 상품 B');
    expect(text).not.toContain('alert');
    expect(text).not.toContain('숨김');
    expect(decodeEntities('&#xAC00;&#44032;&lt;')).toBe('가가<');
  });
});

describe('tokens', () => {
  const signer = new TokenSigner('x'.repeat(40));

  it('서명한 토큰만 통과하고, 종류가 다르거나 변조되면 거부해요', () => {
    const t = signer.sign('access', { cid: 'a', exp: 9_999_999_999 });
    expect(signer.verify('access', t)).toMatchObject({ cid: 'a' });
    expect(signer.verify('refresh', t)).toBeNull();
    const [p, body, sig] = t.split('.');
    const tampered = `${p}.${Buffer.from(JSON.stringify({ cid: 'b', exp: 9_999_999_999 })).toString('base64url')}.${sig}`;
    expect(signer.verify('access', tampered)).toBeNull();
    expect(body).toBeTruthy();
  });

  it('만료된 토큰은 거부해요', () => {
    const t = signer.sign('code', { exp: 100 });
    expect(signer.verify('code', t, 101)).toBeNull();
    expect(signer.verify('code', t, 99)).not.toBeNull();
  });

  it('다른 비밀값으로 만든 토큰은 거부해요', () => {
    const other = new TokenSigner('y'.repeat(40));
    expect(signer.verify('access', other.sign('access', {}))).toBeNull();
  });

  it('PKCE S256과 일회용 기록', () => {
    // RFC 7636 부록 B 예시
    expect(pkceS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    const reg = new OneTimeRegistry();
    expect(reg.consume('a', 9e9)).toBe(true);
    expect(reg.consume('a', 9e9)).toBe(false);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('redirect 정책', () => {
  it('Claude·ChatGPT·루프백은 신뢰, 그 밖의 https는 미신뢰, 위험한 스킴은 거부해요', () => {
    expect(classifyRedirect('https://claude.ai/api/mcp/auth_callback')).toBe('trusted');
    expect(classifyRedirect('https://chatgpt.com/connector_platform_oauth_redirect')).toBe('trusted');
    expect(classifyRedirect('http://localhost:53122/callback')).toBe('trusted');
    expect(classifyRedirect('http://127.0.0.1:9/cb')).toBe('trusted');
    expect(classifyRedirect('https://evil.example/cb')).toBe('untrusted');
    expect(classifyRedirect('cursor://anysphere.cursor-mcp/oauth/callback')).toBe('untrusted');
    expect(classifyRedirect('http://evil.example/cb')).toBe('invalid');
    expect(classifyRedirect('javascript:alert(1)')).toBe('invalid');
    expect(classifyRedirect('https://claude.ai/api/mcp/auth_callback#x')).toBe('invalid');
    expect(classifyRedirect('https://my.app/cb', ['https://my.app/*'])).toBe('trusted');
  });

  it('루프백 redirect는 포트가 달라도 일치로 봐요', () => {
    expect(redirectMatches(['http://localhost/callback'], 'http://localhost:3118/callback')).toBe(true);
    expect(redirectMatches(['http://localhost/callback'], 'http://localhost:3118/other')).toBe(false);
    expect(redirectMatches(['https://a.com/cb'], 'https://a.com/cb2')).toBe(false);
  });

  it('CIMD client_id와 사설망 주소 판별', () => {
    expect(isCimdClientId('https://claude.ai/oauth/claude-code-client-metadata')).toBe(true);
    expect(isCimdClientId('https://example.com/')).toBe(false);
    expect(isCimdClientId('nm_c.abc.def')).toBe(false);
    expect(isPrivateAddress('10.0.0.1')).toBe(true);
    expect(isPrivateAddress('169.254.169.254')).toBe(true);
    expect(isPrivateAddress('::ffff:192.168.0.1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });
});

describe('formActionSource', () => {
  it('redirect URI를 CSP form-action 출처로 바꿔요', () => {
    expect(formActionSource('https://claude.ai/api/mcp/auth_callback')).toBe('https://claude.ai');
    expect(formActionSource('http://localhost:33418/callback')).toBe('http://localhost:33418');
    expect(formActionSource('http://[::1]:5000/cb')).toBe('http://[::1]:5000');
    expect(formActionSource('cursor://anysphere.cursor-retrieval/oauth')).toBe('cursor:');
    expect(formActionSource('not a url')).toBeUndefined();
  });
});
