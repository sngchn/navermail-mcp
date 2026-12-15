import type { MessageStructureObject } from 'imapflow';

export interface AttachmentInfo {
  part: string;
  filename: string;
  type: string;
  sizeKb: number;
}

export interface BodyPlan {
  /** 본문으로 내려받을 파트 번호와 형식 */
  textPart?: { part: string; html: boolean };
  fallbackHtml?: string;
  attachments: AttachmentInfo[];
}

/**
 * BODYSTRUCTURE를 보고 본문 파트 하나만 골라요.
 * 첨부파일까지 통째로 받는 대신 필요한 텍스트 파트만 내려받아서 큰 메일도 빨라요.
 * text/plain을 우선하고, 없으면 text/html을 써요.
 */
export function planBody(root: MessageStructureObject | undefined): BodyPlan {
  const attachments: AttachmentInfo[] = [];
  let plain: string | undefined;
  let html: string | undefined;

  const walk = (node: MessageStructureObject, isRoot: boolean) => {
    const type = (node.type || '').toLowerCase();
    if (node.childNodes?.length && !type.startsWith('message/') && node.disposition?.toLowerCase() !== 'attachment') {
      for (const child of node.childNodes) walk(child, false);
      return;
    }
    // 단일 파트 메일은 part가 비어 있어요. 이때 본문은 "1"번 파트예요
    const part = node.part ?? (isRoot ? '1' : '');
    if (!part) return;
    const filename = node.dispositionParameters?.filename ?? node.parameters?.name;
    const isAttachment = node.disposition?.toLowerCase() === 'attachment' || !!filename;
    if (isAttachment || (!type.startsWith('text/') && type !== '')) {
      if (type.startsWith('multipart/')) return;
      attachments.push({
        part,
        filename: filename ?? '(이름 없음)',
        type,
        sizeKb: Math.ceil((node.size ?? 0) / 1024),
      });
      return;
    }
    if (type === 'text/plain' && !plain) plain = part;
    else if (type === 'text/html' && !html) html = part;
  };

  if (root) walk(root, true);
  const textPart = plain ? { part: plain, html: false } : html ? { part: html, html: true } : undefined;
  return { textPart, attachments, fallbackHtml: plain ? html : undefined };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** 가벼운 HTML → 텍스트 변환. 뉴스레터·광고 메일도 읽을 수 있을 정도로만 정리해요 */
export function htmlToText(html: string): string {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(head|style|script|noscript|title)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<li\b[^>]*>/gi, '\n- ');
  s = s.replace(/<\/(p|div|tr|h[1-6]|table|ul|ol|blockquote|section|article|header|footer)\s*>/gi, '\n');
  s = s.replace(/<(p|div|tr|h[1-6]|table|blockquote)\b[^>]*>/gi, '\n');
  s = s.replace(/<\/t[dh]\s*>/gi, '\t');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  return normalizeWhitespace(s);
}

export function normalizeWhitespace(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t ​]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 문자 수 제한. 잘린 경우 표시해요 */
export function clip(s: string, maxChars: number): { text: string; truncated: boolean } {
  if (s.length <= maxChars) return { text: s, truncated: false };
  return { text: `${s.slice(0, maxChars)}…`, truncated: true };
}
