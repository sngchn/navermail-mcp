import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

export const accessMode = z.enum(['readonly', 'organize', 'full']).default('readonly');
export type AccessMode = z.infer<typeof accessMode>;
export function publicOrigin(s: string) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && u.origin === s.replace(/\/$/, '');
  } catch {
    return false;
  }
}

const imapSchema = z.object({
  MAIL_ACCESS_MODE: accessMode,
  NAVER_EMAIL: z.string().min(3, 'NAVER_EMAIL(네이버 메일 주소)이 필요해요'),
  NAVER_APP_PASSWORD: z.string().min(1, 'NAVER_APP_PASSWORD(애플리케이션 비밀번호)가 필요해요'),
  IMAP_HOST: z.string().default('imap.naver.com'),
  IMAP_PORT: z.coerce.number().int().positive().default(993),
  IMAP_SECURE: bool.default(true),
  /** 휴지통 폴더를 자동으로 못 찾을 때 직접 지정 (예: "휴지통") */
  TRASH_FOLDER: z.string().optional(),
  /** 마지막 사용 후 이 시간(ms)이 지나면 IMAP 연결을 닫아요 */
  IMAP_IDLE_CLOSE_MS: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(10 * 60_000),
  /** 날짜를 보여줄 시간대 */
  DISPLAY_TIMEZONE: z.string().default('Asia/Seoul'),
});

const httpSchema = z.object({
  MAIL_ACCESS_MODE: accessMode,
  OAUTH_STATE_DIR: z.string().min(1).optional(),
  ALLOWED_ORIGINS: z
    .string()
    .optional()
    .transform(
      (s) =>
        s
          ?.split(',')
          .map((x) => x.trim())
          .filter(Boolean) ?? [],
    )
    .pipe(
      z.array(
        z.string().refine((s) => {
          try {
            const u = new URL(s);
            return (
              u.origin === s &&
              (u.protocol === 'https:' ||
                (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
            );
          } catch {
            return false;
          }
        }),
      ),
    ),
  PORT: z.coerce.number().int().positive().default(8787),
  HOST: z.string().default('0.0.0.0'),
  /** 외부에서 접속하는 주소. 예: https://my-naver-mail.fly.dev (끝에 / 없이) */
  PUBLIC_URL: z
    .string()
    .url()
    .refine(publicOrigin, '경로 없는 HTTPS 주소를 넣어 주세요')
    .transform((u) => u.replace(/\/+$/, '')),
  /** 토큰 서명용 비밀값. 32자 이상 무작위 문자열 */
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET은 32자 이상이어야 해요'),
  /** 커넥터를 연결할 때 브라우저에서 입력하는 연결 비밀번호 */
  OWNER_PASSWORD: z.string().min(10, 'OWNER_PASSWORD는 10자 이상이어야 해요'),
  /** (선택) 고정 Bearer 토큰. Claude Code나 요청 헤더 방식에서 OAuth 대신 사용 */
  MCP_STATIC_TOKEN: z.string().min(32, 'MCP_STATIC_TOKEN은 32자 이상이어야 해요').optional(),
  /**
   * true면 신뢰 목록(Claude, ChatGPT, 로컬 루프백, EXTRA_REDIRECT_URIS)에 없는 redirect URI를 거부해요.
   * false면 허용하되 연결 화면에 경고를 크게 보여줘요.
   */
  STRICT_REDIRECTS: bool.default(true),
  /** (선택) 쉼표로 구분한 추가 신뢰 redirect URI (끝이 *면 접두사 일치) */
  EXTRA_REDIRECT_URIS: z
    .string()
    .optional()
    .transform((s) =>
      s
        ? s
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [],
    ),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(3600),
  REFRESH_TOKEN_TTL_SEC: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * 24 * 3600),
});

export type ImapConfig = z.infer<typeof imapSchema>;
export type HttpConfig = z.infer<typeof httpSchema>;

function parse<T extends z.ZodTypeAny>(schema: T, env: NodeJS.ProcessEnv): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    // 값 자체는 절대 출력하지 않아요 (비밀번호 노출 방지)
    throw new Error(`환경 변수 설정이 올바르지 않아요:\n${lines.join('\n')}`);
  }
  return result.data;
}

export const loadImapConfig = (env: NodeJS.ProcessEnv = process.env): ImapConfig => parse(imapSchema, env);

export const loadHttpConfig = (env: NodeJS.ProcessEnv = process.env): HttpConfig => parse(httpSchema, env);
