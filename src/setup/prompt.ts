import { createInterface, type Interface } from 'node:readline';
import { Writable } from 'node:stream';

const out = process.stdout;
const color = out.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
export const bold = paint('1');
export const dim = paint('2');
export const green = paint('32');
export const yellow = paint('33');
export const red = paint('31');
export const cyan = paint('36');

export const say = (s = '') => out.write(`${s}\n`);

function onCancel(): never {
  out.write(`\n${yellow('설정을 멈췄어요. 저장하기 전이었다면 .env는 그대로예요.')}\n`);
  process.exit(130);
}

let rl: Interface | null = null;
let muted = false;
const queue: string[] = [];
let waiter: { resolve: (s: string) => void; reject: (e: Error) => void } | null = null;
let ended = false;

/** 입력이 끊겼을 때(Ctrl+D, 파이프 끝) 쓰는 오류 */
export class InputEndedError extends Error {
  constructor() {
    super('입력이 끝났어요');
  }
}

function getInterface(): Interface {
  if (rl) return rl;
  const sink = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) out.write(chunk);
      cb();
    },
  });
  const iface = createInterface({ input: process.stdin, output: sink, terminal: Boolean(process.stdin.isTTY) });
  iface.on('SIGINT', onCancel);
  // 붙여넣기나 파이프로 여러 줄이 한꺼번에 와도 잃어버리지 않게 줄을 모아 둬요
  iface.on('line', (line) => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w.resolve(line);
    } else queue.push(line);
  });
  iface.on('close', () => {
    ended = true;
    rl = null;
    waiter?.reject(new InputEndedError());
    waiter = null;
  });
  rl = iface;
  return iface;
}

/** 입력을 다 받았으면 불러 주세요. 안 부르면 프로그램이 끝나지 않아요 */
export function closePrompt(): void {
  rl?.close();
}

/** 한 줄을 입력받아요. hidden이면 입력한 글자를 화면에 보여주지 않아요 */
async function readLine(prompt: string, hidden: boolean): Promise<string> {
  const queued = queue.shift();
  if (queued === undefined && ended) throw new InputEndedError();
  const iface = getInterface();
  muted = false;
  iface.setPrompt(prompt);
  iface.prompt();
  muted = hidden;
  try {
    if (queued !== undefined) return queued;
    return await new Promise<string>((resolve, reject) => {
      waiter = { resolve, reject };
    });
  } finally {
    muted = false;
    if (hidden || !process.stdin.isTTY) out.write('\n');
  }
}

/** 기본값이 있으면 Enter만 눌러도 그 값을 써요 */
export async function ask(question: string, def?: string): Promise<string> {
  const hint = def ? dim(` [${def}]`) : '';
  const answer = (await readLine(`${cyan('?')} ${question}${hint} `, false)).trim();
  return answer || def || '';
}

/** 비밀번호처럼 화면에 보이면 안 되는 값을 입력받아요 */
export async function askSecret(question: string, keepHint?: string): Promise<string> {
  const hint = keepHint ? dim(` (${keepHint}: Enter)`) : '';
  return readLine(`${cyan('?')} ${question}${hint} ${dim('입력해도 화면에 보이지 않아요')} `, true);
}

export async function confirm(question: string, def = true): Promise<boolean> {
  const hint = dim(def ? ' [Y/n]' : ' [y/N]');
  for (;;) {
    const a = (await readLine(`${cyan('?')} ${question}${hint} `, false)).trim().toLowerCase();
    if (!a) return def;
    if (['y', 'yes', 'ㅛ', '네', '예', '응'].includes(a)) return true;
    if (['n', 'no', 'ㅜ', '아니', '아니요', '아니오'].includes(a)) return false;
    say(yellow('  y 또는 n으로 답해 주세요.'));
  }
}

export async function choose<T extends string>(question: string, options: [T, string][], def: T): Promise<T> {
  say(`${cyan('?')} ${question}`);
  options.forEach(([, label], i) => say(`  ${bold(String(i + 1))}. ${label}`));
  const defIndex = options.findIndex(([v]) => v === def) + 1;
  for (;;) {
    const a = (await readLine(`  번호를 골라 주세요${dim(` [${defIndex}]`)} `, false)).trim();
    const n = a ? Number(a) : defIndex;
    const picked = options[n - 1];
    if (Number.isInteger(n) && picked) return picked[0];
    say(yellow(`  1부터 ${options.length} 중에서 골라 주세요.`));
  }
}
