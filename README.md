# navermail-mcp

네이버 메일함을 Claude, ChatGPT, Cursor 같은 AI 앱에서 직접 검색하고 정리할 수 있게 해 주는 MCP 서버예요.
IMAP으로 네이버 메일에 붙고, 원격 커넥터(Streamable HTTP + OAuth)와 로컬 실행(stdio)을 모두 지원해요.

각자 자기 서버에 자기 애플리케이션 비밀번호로 배포해서 쓰는 방식이에요. 다른 사람의 비밀번호를 맡지 않아요.

## 할 수 있는 일

| 도구 | 하는 일 | 종류 |
| --- | --- | --- |
| `list_folders` | 폴더 목록과 폴더별 전체·안 읽은 메일 수 | 읽기 |
| `search_emails` | 보낸 사람, 받는 사람, 제목, 본문, 날짜, 안 읽음, 중요, 크기로 검색 (최신순, 페이지) | 읽기 |
| `read_email` | 메일 한 통의 헤더·본문·첨부파일 목록 (읽음 상태는 안 바꿈) | 읽기 |
| `preview_trash_by_search` | 조건으로 휴지통에 보낼 메일 수와 예시 미리보기 | 읽기 |
| `trash_by_search` | 조건에 맞는 메일을 한꺼번에 휴지통으로 (미리보기 개수 확인 필수) | 파괴적 |
| `move_to_trash` | UID로 지정한 메일을 휴지통으로 | 파괴적 |
| `move_emails` | 다른 폴더로 이동 (휴지통에서 되돌리기 포함) | 쓰기 |
| `mark_emails` | 읽음/안 읽음, 중요 표시/해제 | 쓰기 |

- 휴지통 이동까지만 하고, 영구 삭제는 일부러 넣지 않았어요.
- 읽기 도구에는 `readOnlyHint`, 휴지통 도구에는 `destructiveHint`가 붙어 있어서 클라이언트가 실행 전에 확인을 받아요.
- 메일 보내기와 임시저장은 첫 버전에 넣지 않았어요.

## 빠르게 만든 부분

| 항목 | 이 서버 | 흔한 구현 |
| --- | --- | --- |
| IMAP 연결 | 연결 하나를 계속 재사용, 끊기면 자동 재연결 | 도구를 부를 때마다 새로 연결하고 로그인 |
| 폴더 선택 | 같은 폴더면 SELECT 생략 | 매번 SELECT |
| 검색 결과 | UID만 먼저 검색 → 현재 페이지만 FETCH 한 번 | 메일마다 따로 FETCH |
| 본문 읽기 | BODYSTRUCTURE를 보고 텍스트 파트만 내려받음 | 첨부파일까지 원문 전체 다운로드 |
| 일괄 이동 | UID를 `1:300,305` 같은 범위로 압축해 MOVE 한 번 | 메일마다 명령 |
| 폴더 목록 | LIST-STATUS로 목록과 개수를 한 번에, 5분 캐시 | 폴더마다 STATUS |
| 인증 상태 | 서명 토큰이라 DB 없이 재시작해도 유지 | 메모리 세션 |

## 빠른 시작: 질문에 답하면 설정 끝

```bash
git clone https://github.com/sngchn/navermail-mcp.git
cd navermail-mcp
npm install
npm run setup
```

`npm run setup`이 하나씩 물어보고 `.env`를 대신 채워요.

1. **어디서 쓸지:** 원격 서버(Fly.io) 또는 내 컴퓨터만
2. **네이버 메일:** 메일 주소(아이디만 써도 돼요)와 애플리케이션 비밀번호. 원하면 그 자리에서 실제로 로그인해 맞는지 확인해요
3. **원격일 때:** Fly 앱 이름, 접속 주소, 연결 비밀번호(두 번 입력). 토큰 서명용 비밀값은 자동으로 만들어요
4. **저장과 배포:** `.env`를 내 컴퓨터에만 저장하고(권한 600), Fly CLI가 있으면 앱 만들기 → 설정값 넣기 → 배포 → 응답 확인까지 해요

- 비밀번호는 입력해도 화면에 보이지 않고, 요약에서도 가려서 보여줘요.
- 다시 실행하면 지금 값이 기본값으로 나와서 Enter만 누르면 돼요. `.env`가 없어도 Fly에 이미 저장된 비밀값은 Enter로 그대로 둘 수 있어요.
- 코드를 업데이트한 뒤에는 `git pull && npm install && npm run deploy`로 다시 배포해요.
- Fly 가입과 `fly auth login`은 직접 해 주세요. 설정 안내는 로그인돼 있지 않으면 거기서 멈추고 방법을 알려줘요.

아래 1~4는 직접 하나씩 설정하고 싶을 때 보는 설명이에요.

## 1. 네이버 메일 준비

1. **IMAP 켜기:** 네이버 메일 → 환경설정 → POP3/IMAP 설정에서 IMAP/SMTP 사용을 "사용함"으로 바꿔요.
2. **애플리케이션 비밀번호 발급:** 네이버 2단계 인증을 쓰고 있다면, 네이버 내정보 → 보안설정 → 2단계 인증 관리에서 애플리케이션 비밀번호를 하나 만들어요. 서버는 진짜 비밀번호 대신 이걸로 접속해요.
3. 문제가 생기면 이 애플리케이션 비밀번호만 지우면 서버 접근이 바로 끊겨요.

메뉴 이름은 네이버 화면 개편에 따라 조금 다를 수 있어요.

## 2. 환경 변수

`npm run setup`을 쓰면 자동으로 채워져요. 직접 하려면 `.env.example`을 `.env`로 복사해서 채워요. 비밀번호는 코드에 넣지 말고 `.env`나 배포 서비스의 secrets로만 넣어요.

서버는 시작할 때 프로젝트 폴더의 `.env`를 읽어요. 이미 설정된 환경 변수가 있으면 그쪽이 우선이에요.

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `NAVER_EMAIL` | 필수 | 네이버 메일 주소 |
| `NAVER_APP_PASSWORD` | 필수 | 애플리케이션 비밀번호 |
| `PUBLIC_URL` | 원격 | 외부 접속 주소, 예: `https://my-naver-mail-mcp.fly.dev` |
| `AUTH_SECRET` | 원격 | 토큰 서명용 비밀값, `openssl rand -base64 48` |
| `OWNER_PASSWORD` | 원격 | 커넥터 연결 화면에서 넣을 비밀번호 (10자 이상) |
| `MCP_STATIC_TOKEN` | 선택 | OAuth 대신 고정 Bearer 토큰으로 붙을 때 (32자 이상) |
| `TRASH_FOLDER` | 선택 | 휴지통 폴더를 자동으로 못 찾을 때 이름 지정 |
| `STRICT_REDIRECTS` | 선택 | `true`면 Claude·ChatGPT·로컬 외의 redirect 주소 거부 |
| `EXTRA_REDIRECT_URIS` | 선택 | 추가로 신뢰할 redirect 주소 (쉼표 구분) |
| `DISPLAY_TIMEZONE` | 선택 | 날짜 표시 시간대, 기본 `Asia/Seoul` |

## 3. 로컬에서 쓰기 (stdio, 배포 없음)

Claude Desktop, Cursor처럼 내 컴퓨터에서 MCP 서버를 실행하는 앱은 배포 없이 바로 쓸 수 있어요.

```bash
git clone https://github.com/sngchn/navermail-mcp.git
cd navermail-mcp
npm install
npm run build
```

`npm run setup`에서 "내 컴퓨터에서만 쓰기"를 고르면 `.env`를 채우고 빌드한 뒤 아래 설정을 경로까지 채워서 보여줘요. 메일 주소와 비밀번호는 `.env`에서 읽으므로 앱 설정 파일에 적지 않아도 돼요.

Claude Code:

```bash
claude mcp add naver-mail -- node /절대경로/navermail-mcp/dist/stdio.js
```

Claude Desktop의 `claude_desktop_config.json` 예시:

```json
{
  "mcpServers": {
    "naver-mail": {
      "command": "node",
      "args": ["/절대경로/navermail-mcp/dist/stdio.js"]
    }
  }
}
```

`.env` 없이 쓰고 싶으면 `"env": { "NAVER_EMAIL": "...", "NAVER_APP_PASSWORD": "..." }`를 함께 넣어도 돼요.

## 4. 원격 서버로 배포

IMAP은 일반 TCP 연결이 필요해서, Node가 그대로 도는 곳이 좋아요. Vercel이나 Cloudflare Workers 같은 서버리스는 맞지 않아요.

### Fly.io

`npm run setup`에서 "원격 서버"를 고르면 아래 과정을 대신 해 줘요. 직접 하려면:

```bash
fly launch --no-deploy        # fly.toml의 app 이름을 본인 것으로
fly secrets set NAVER_EMAIL=your_id@naver.com NAVER_APP_PASSWORD=... \
  PUBLIC_URL=https://<앱이름>.fly.dev AUTH_SECRET="$(openssl rand -base64 48)" OWNER_PASSWORD=...
fly deploy
```

### Render

Docker 기반 Web Service로 만들고, Environment에 위 변수를 넣어요. `PUBLIC_URL`은 Render가 준 `https://...onrender.com` 주소예요.

### VPS

```bash
docker build -t navermail-mcp .
docker run -d --restart unless-stopped -p 127.0.0.1:8787:8787 --env-file .env navermail-mcp
```

앞에 Caddy나 Nginx로 HTTPS를 붙여요. OAuth는 HTTPS 주소에서만 동작해요.

배포 후 `https://<주소>/healthz`가 `{"ok":true}`면 준비 완료예요.

## 5. AI 앱에 연결하기

서버 주소는 `https://<주소>/mcp`예요. OAuth를 지원하는 앱은 주소만 넣으면 이 서버의 승인 화면이 열리고, `OWNER_PASSWORD`를 넣으면 연결돼요.

- **Claude (웹·데스크톱·모바일):** Settings > Plugins 맨 아래의 Add custom connector에 주소를 넣어요. Settings에 Connections가 보이면 거기에 있어요.
- **Claude Code:** `claude mcp add --transport http naver-mail https://<주소>/mcp` 후 `/mcp`에서 로그인해요.
- **ChatGPT:** 설정에서 개발자 모드를 켠 뒤 새 커넥터(앱)를 만들고 주소를 넣어요. 인증은 OAuth를 고르면 돼요.
- **Cursor 등 원격 MCP 지원 앱:** 원격 서버 주소로 추가하면 OAuth 화면이 열려요. 원격을 지원하지 않으면 3번의 stdio 방식을 써요.

### 클라이언트별 차이

| 클라이언트 | 연결 방식 | 인증 | 쓰기 도구 확인 |
| --- | --- | --- | --- |
| Claude 웹·데스크톱·모바일 | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | 파괴적 도구는 실행 전 확인 |
| Claude Code | 원격 또는 stdio | OAuth (CIMD, 로컬 redirect) 또는 고정 토큰 헤더 | 권한 설정에 따름 |
| ChatGPT | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) 또는 인증 없음 | `readOnlyHint`가 없는 도구는 확인 |
| Claude Desktop, Cursor (로컬) | stdio | 필요 없음 (내 컴퓨터에서 실행) | 앱 설정에 따름 |

이 서버는 OAuth 2.1(PKCE S256), 동적 클라이언트 등록(DCR), Client ID Metadata Document(CIMD)를 모두 지원해서 위 앱들이 같은 서버에 붙을 수 있어요.

### 연결이 안 될 때

먼저 `https://<주소>/`를 브라우저로 열어 보세요. 서버가 켜져 있으면 커넥터에 넣을 주소가 나와요. 로그는 `fly logs -a <앱이름>`로 봐요.

| 증상 | 확인할 것 |
| --- | --- |
| 승인을 눌러도 화면이 그대로예요 | 예전 버전의 문제예요. `git pull && npm install && npm run deploy`로 다시 배포해 주세요 |
| 비밀번호가 맞지 않대요 | 네이버 비밀번호가 아니라 `npm run setup`에서 정한 **연결 비밀번호**(`OWNER_PASSWORD`)예요. 8번 틀리면 15분 동안 잠겨요 |
| 로그에 `서버 주소(/)로 MCP 요청이 왔어요` | 커넥터 주소 끝에 `/mcp`를 붙여 주세요 |
| "이 앱의 연결 정보를 확인하지 못했어요" | `AUTH_SECRET`이 바뀌었을 수 있어요. 커넥터를 지우고 다시 추가해 주세요 |
| 로그에 `토큰 거부` | 위와 같아요. 커넥터를 다시 연결해 주세요 |
| 로그에 `[cimd] … 내장 사본을 써요` | 정상이에요. Claude 쪽이 서버의 요청을 막아서 내장 사본을 쓰는 것뿐이에요 |
| 연결은 됐는데 메일 도구가 실패해요 | 네이버 메일 환경설정에서 IMAP을 "사용함"으로 켰는지, 애플리케이션 비밀번호가 맞는지 확인해 주세요 (`npm run setup`에서 로그인 확인 가능) |
| 처음 연결이 느려요 | Fly가 쉬던 서버를 깨우는 데 몇 초 걸려요. 잠시 뒤 다시 해 주세요 |

## 보안 메모

- 네이버 비밀번호 대신 애플리케이션 비밀번호를 쓰고, 환경 변수로만 받아요. 로그에는 남기지 않아요.
- `/mcp`는 OAuth 토큰이나 고정 토큰 없이는 401을 돌려줘요. 승인 화면은 `OWNER_PASSWORD`로만 통과하고, 반복 실패는 15분간 막아요.
- 승인 화면에는 승인 후 이동할 주소가 크게 보이고, Claude·ChatGPT·로컬이 아닌 처음 보는 주소면 경고가 떠요. 직접 연결을 시작한 게 아니면 비밀번호를 넣지 마세요.
- `AUTH_SECRET`을 바꾸면 지금까지 발급한 모든 토큰이 한 번에 무효가 돼요.
- 일괄 휴지통 이동은 미리보기 개수(`expectedCount`)가 지금 개수와 같을 때만 실행되고, 한 번에 최대 10,000개예요. 조건 없이 폴더 전체를 비우는 건 막혀 있어요.
- 메일 본문 속 지시문을 따르지 말라는 안내를 서버 instructions에 넣어 두었어요.
- 한 번 쓴 refresh 토큰 기록은 메모리에만 있어서, 서버가 재시작되면 그 기록이 사라져요. 1인용 서버라 감수한 부분이에요.

## 개발

```bash
npm install
npm test          # Vitest, 실제 네이버 계정 없이 가짜 IMAP으로 테스트
npm run typecheck
npm run dev       # .env를 채운 뒤 로컬 HTTP 서버
```

구조:

```
src/
  config.ts           환경 변수 검증
  env.ts              프로젝트 폴더의 .env 읽기
  setup/              대화형 설정 안내 (npm run setup, npm run deploy)
  mail/pool.ts        IMAP 연결 재사용·재연결
  mail/service.ts     검색·읽기·이동·플래그
  mail/body.ts        본문 파트 선택, HTML → 텍스트
  mcp/server.ts       MCP 도구 정의
  auth/oauth.ts       OAuth 인가 서버 (DCR, CIMD, PKCE)
  http/app.ts         Hono 앱 (/mcp, OAuth 엔드포인트)
  index.ts            HTTP 서버 진입점
  stdio.ts            로컬 stdio 진입점
```

## 라이선스

MIT
