import type { MessageAddressObject } from 'imapflow';

export function formatAddress(a: MessageAddressObject | undefined): string {
  if (!a) return '';
  const addr = a.address ?? '';
  return a.name && a.name !== addr ? `${a.name} <${addr}>` : addr;
}

export const formatAddresses = (list: MessageAddressObject[] | undefined): string[] =>
  (list ?? []).map(formatAddress).filter(Boolean);

/** "2026-12-15 13:05" 형식으로, 지정한 시간대 기준 */
export function makeDateFormatter(timeZone: string) {
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return (d: Date | string | undefined): string => {
    if (!d) return '';
    const date = d instanceof Date ? d : new Date(d);
    return Number.isNaN(date.getTime()) ? '' : fmt.format(date);
  };
}

/**
 * UID 목록을 IMAP 범위 문자열로 압축해요. [1,2,3,5,8,9] → "1:3,5,8:9"
 * 수천 개를 정리할 때 명령어 길이를 크게 줄여 줘요.
 */
export function compressUids(uids: number[]): string {
  const sorted = [...new Set(uids)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    const start = sorted[i]!;
    let end = start;
    while (i + 1 < sorted.length && sorted[i + 1] === end + 1) end = sorted[++i]!;
    out.push(start === end ? `${start}` : `${start}:${end}`);
    i++;
  }
  return out.join(',');
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** "YYYY-MM-DD" → UTC 자정 Date (IMAP 날짜 검색은 날짜만 비교해요) */
export function parseDay(s: string, addDays = 0): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) throw new Error(`날짜는 YYYY-MM-DD 형식이어야 해요: ${s}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`올바르지 않은 날짜예요: ${s}`);
  d.setUTCDate(d.getUTCDate() + addDays);
  return d;
}
