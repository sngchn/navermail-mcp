import { createHash, randomUUID } from 'node:crypto';

// One account per MailService. Never store message text or credentials.
export class ExpiringStore<T> {
  private entries = new Map<string, { expires: number; value: T }>();
  constructor(
    private ttlMs: number,
    private capacity = 100,
  ) {}

  add(value: T) {
    const now = Date.now();
    for (const [key, entry] of this.entries) if (entry.expires <= now) this.entries.delete(key);
    if (this.entries.size >= this.capacity) this.entries.delete(this.entries.keys().next().value!);
    const id = randomUUID();
    this.entries.set(id, { expires: now + this.ttlMs, value });
    return id;
  }

  take(id: string) {
    const entry = this.entries.get(id);
    this.entries.delete(id);
    if (entry && entry.expires > Date.now()) return entry.value;
  }
}

export function fingerprint(criteria: object, ...parts: unknown[]) {
  const keys = Object.entries(criteria)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha256')
    .update(JSON.stringify([keys, ...parts]))
    .digest('base64url');
}

export type Receipt = {
  from: string;
  to: string;
  fromValidity: string;
  toValidity: string;
  uids: number[];
};

export function outcome(
  requested: number,
  confirmed: number,
  unknown: number,
  missing: number[],
  operationId: string = randomUUID(),
) {
  const notAttempted = requested - confirmed - unknown - missing.length;
  const status =
    confirmed === requested
      ? 'complete'
      : confirmed
        ? 'partial'
        : unknown
          ? 'unknown'
          : notAttempted
            ? 'cancelled'
            : 'not_found';
  return {
    operationId,
    status,
    requested,
    confirmed,
    unknown,
    notAttempted,
    notFound: missing,
    nextAction: status === 'complete' ? undefined : '자동 재실행하지 말고 해당 폴더를 다시 검색해 실제 상태를 확인하세요.',
  };
}
