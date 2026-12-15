# 설치 및 운영 참고서

[처음 설치하기](../README.md) · [로컬 설정](#로컬-설정) · [원격 연결](#원격-연결) · [환경 변수](#설정) · [권한과 보안](#보안) · [도구](#도구) · [개발](#개발)

## npx 설치 관리

- 설치 명령 끝에 공백과 `check`를 붙이면 로컬 계정의 최근 메일 제목만 다시 확인합니다. `--help`로 전체 명령을 봅니다.
- 사용자 폴더의 `.config/navermail-mcp`에 로컬 설정(`local.env`), 원격 설정(`remote.env`), 버전별 실행 파일을 저장합니다. 앱은 설치한 Node.js와 실행 파일을 직접 사용합니다. 설정 파일과 백업은 공유하지 마세요.
- [로컬 업데이트 명령](../README.md#업데이트)은 GitHub 최신 릴리스를 확인하고 실행 파일을 교체합니다. 메일 로그인이나 권한 재설정은 필요 없습니다. 업데이트 후 앱을 재시작하세요.
- v0.3.0 또는 v0.3.1에서 자동 등록한 Claude Desktop은 기존 설정을 백업하고 실행 경로를 변경합니다. 직접 등록한 앱에서는 기존 `args`의 첫 번째 경로를 출력된 `stdio.mjs` 경로로 한 번만 바꾸고 `--personal`은 유지하세요.
- Fly.io는 최신 [설치 명령](../README.md#설치) 끝에 공백과 `deploy`를 붙이면 기존 원격 설정을 유지한 채 코드를 다시 배포합니다.
- 연결을 해제하려면 각 앱에서 `naver-mail`을 삭제하고 앱을 종료하세요. 설정을 되돌릴 때는 설치 중 표시된 `.bak` 파일에서 필요한 항목을 복원하세요. 원격 서버도 사용한다면 별도로 중지하세요. 모두 해제한 뒤 네이버에서 전용 앱 비밀번호를 폐기하고 위 폴더를 삭제하세요.

## 로컬 설정

아래는 소스에서 직접 설치할 때 쓰는 예시입니다. npx 사용자는 설치 화면의 경로와 `--personal` 인자를 그대로 사용하세요.

```bash
git clone https://github.com/sngchn/navermail-mcp.git
cd navermail-mcp
npm ci
npm run setup
```


설치 프로그램이 출력한 절대 경로를 사용합니다. 폴더를 옮겼다면 앱의 경로도 수정하세요. 앱에서 Node.js를 찾지 못하면 `node -p "process.execPath"`의 결과를 `command`에 넣으세요.

```bash
claude mcp add naver-mail -- node /절대경로/navermail-mcp/dist/stdio.js
```

Claude Desktop은 `claude_desktop_config.json`에 넣습니다.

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

메일 주소와 비밀번호는 프로젝트 폴더의 `.env`에서 읽습니다. `.env` 없이 쓰려면 `"env": { "NAVER_EMAIL": "...", "NAVER_APP_PASSWORD": "..." }`를 같이 넣으면 됩니다.

## 원격 연결

배포한 서버의 HTTPS 주소에 `/mcp`를 붙입니다. 앱에서 지원하는 연결 방식과 승인 정책을 확인하세요. 아래 표는 설정 예시이며 앱별 실사용 검증 결과는 아닙니다.

| 클라이언트 | 연결 방식 | 인증 | 쓰기 도구 확인 |
| --- | --- | --- | --- |
| Claude 웹·데스크톱·모바일, Claude Duet | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | 앱 설정에 따름 |
| Claude Code | 원격 또는 stdio | OAuth 또는 고정 토큰 헤더 | 권한 설정에 따름 |
| ChatGPT, dots | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | 앱 설정에 따름 |
| Meta Muse | 원격 (Streamable HTTP) | API 키 (`MCP_STATIC_TOKEN`) | 앱 설정에 따름 |
| Meta Muse Code | 원격 | OAuth (`muse mcp login`) 또는 API 키 | 앱 설정에 따름 |
| Claude Desktop (로컬) | stdio | 필요 없음 | 앱 설정에 따름 |

Claude 웹에서는 커넥터 추가 메뉴를 이용합니다. Claude Code에서는 아래 명령의 주소를 바꾸고 `/mcp`에서 인증하세요.

```bash
claude mcp add --transport http naver-mail https://your-app.fly.dev/mcp
```

ChatGPT 등에서 사용자 지정 MCP를 추가할 때는 OAuth를 선택하세요. API 키를 쓰는 앱에는 `MCP_STATIC_TOKEN`을 설정합니다. OAuth 연결 비밀번호나 네이버 애플리케이션 비밀번호를 API 키로 사용하지 마세요.

### 직접 배포하기

배포 환경에서 네이버 IMAP으로 나가는 TLS 연결과 외부에서 접근 가능한 HTTPS 주소가 필요합니다. 서버의 `PUBLIC_URL`에는 경로나 `/mcp`를 제외한 원점만 입력하세요.

- **Fly.io**에서 자동 설정을 이용하려면 [Fly CLI](https://fly.io/docs/flyctl/install/)로 로그인한 뒤 `npm run setup`을 실행합니다. 수동 배포라면 본인의 앱 이름으로 `fly.toml`을 설정하고 아래 필수 키를 Fly secrets에 등록한 뒤 `fly deploy`를 실행합니다.
- **Render**에서는 Docker Web Service를 만들고 서비스의 환경 변수에 아래 필수 키를 등록합니다.
- **VPS**에서는 아래 예처럼 로컬 포트에만 바인딩한 뒤 Caddy나 Nginx로 HTTPS를 연결합니다. Docker의 환경 변수 파일은 값에 따옴표를 붙이지 않는 형식을 사용하세요.

```bash
docker build -t navermail-mcp .
docker run -d --restart unless-stopped -p 127.0.0.1:8787:8787 --env-file .env navermail-mcp
```

### 연결 진단

1. 브라우저로 서버의 `/`를 열어 연결 주소를 확인합니다. `/healthz`가 `{"ok":true}`를 반환하면 HTTP 프로세스가 응답한 것입니다.
2. AI 앱에서 인증하고 도구 목록을 조회합니다. 인증 정보 없이 `/mcp`를 직접 열면 401 응답이 정상입니다.
3. 앱에서 `list_folders`와 `search_emails`를 호출해 실제 IMAP 로그인과 검색까지 확인합니다.
4. Fly 로그는 `fly logs -a <앱 이름>`으로 확인합니다. 토큰 거부가 계속되면 서버 주소와 서명 키가 바뀌었는지 살피고 커넥터를 다시 연결하세요. 브라우저에서 직접 호출할 때만 403이 발생하면 허용 출처 설정을 확인하세요.

## 설정

`npm run setup`은 기본 설정을 저장합니다. 나머지 옵션은 [환경 변수 예시](../.env.example)를 참고해 `.env`에 직접 추가하세요. 이미 설정된 환경 변수가 있으면 `.env`보다 우선합니다.

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `MAIL_ACCESS_MODE` | 선택 | readonly, organize, full |
| `ALLOWED_ORIGINS` | 선택 | 브라우저에서 직접 호출할 추가 출처. 예시 `http://localhost:6274`. 경로 없이 쉼표 구분 |
| `OAUTH_STATE_DIR` | 선택 | 사용한 코드·갱신 토큰·미리보기의 식별자 해시 기록용 쓰기 가능한 영속 디렉터리 |
| `NAVER_EMAIL` | 필수 | 네이버 메일 주소 |
| `NAVER_APP_PASSWORD` | 필수 | 애플리케이션 비밀번호 |
| `PUBLIC_URL` | 원격 | 외부 접속 주소. 예: `https://my-naver-mail.fly.dev` |
| `AUTH_SECRET` | 원격 | 토큰 서명용 비밀값 (`openssl rand -base64 48`) |
| `OWNER_PASSWORD` | 원격 | 승인 화면에서 넣는 연결 비밀번호, 10자 이상 |
| `MCP_STATIC_TOKEN` | 선택 | OAuth 대신 API 키(Bearer 헤더)로 연결할 때, 32자 이상. Meta Muse 등 |
| `TRASH_FOLDER` | 선택 | 휴지통 폴더를 자동으로 못 찾을 때 이름 지정 |
| `STRICT_REDIRECTS` | 선택 | 기본 true. 신뢰 목록 외의 redirect 주소 거부 |
| `EXTRA_REDIRECT_URIS` | 선택 | 추가로 허용할 redirect 주소 (쉼표로 구분) |
| `DISPLAY_TIMEZONE` | 선택 | 날짜 표시 시간대, 기본값 `Asia/Seoul` |
| `IMAP_IDLE_CLOSE_MS` | 선택 | 작업 후 유휴 연결을 닫기까지의 시간. 기본 600000ms(10분) |
| `ACCESS_TOKEN_TTL_SEC` | 선택 | OAuth 액세스 토큰 유효 시간. 기본 3600초 |
| `REFRESH_TOKEN_TTL_SEC` | 선택 | OAuth 갱신 토큰 유효 시간. 기본 2592000초(30일) |

### 업데이트

소스 설치에서 코드만 바꿀 때는 설치 폴더에서 아래 명령을 실행한 뒤, 사용하는 환경에 맞게 빌드하거나 배포합니다.

```bash
git pull --ff-only
npm ci
```

- 로컬은 `npm run build` 후 AI 앱을 다시 시작합니다.
- Fly.io는 `npm run deploy`로 기존 설정을 유지한 채 배포합니다. 로컬 `.env` 변경은 이 명령으로 동기화되지 않습니다.
- 설정도 변경할 때는 `npm run setup`을 실행하고 배포 대상과 적용할 키를 확인하세요. 원격에서 보유한 키를 삭제하려면 해당 서비스에서 직접 제거해야 합니다.
- 0.1에서 0.2로 업그레이드하면 기본 권한이 읽기 전용으로 바뀝니다. 쓰기 권한을 추가할 때는 OAuth를 다시 승인하세요. 고정 API 키에는 서버 권한 전체가 적용됩니다.

## 보안

- 네이버 비밀번호 대신 애플리케이션 비밀번호를 씁니다. 비밀번호와 토큰은 로그에 남기지 않습니다.
- `/mcp`는 토큰 없이 부르면 401을 돌려줍니다. 승인 화면은 연결 비밀번호로만 통과하고, 여러 번 틀리면 15분 동안 막힙니다.
- 승인 화면에서 앱과 이동할 주소, 권한을 확인하세요. 서버 간 요청처럼 Origin이 없으면 Bearer 인증을 확인합니다. 브라우저가 Origin을 보내면 서버 주소 및 추가 허용 목록도 검사합니다. OAuth에서 `mail.read`는 조회 전용이며 `mail`은 승인 시점의 서버 권한을 상한으로 사용합니다.
- 미리보기는 한 번에 최대 10,000통까지 실행할 수 있습니다. 빈 조건, 공백 검색어, 0KB 조건은 거부합니다. 정상적인 조건도 모든 메일에 일치할 수 있습니다.
- 기본적으로 사용 기록은 메모리에 있습니다. 재시작 시 사용 기록이 사라져 만료 전 코드·갱신 토큰·원격 미리보기의 재사용 방지가 약해집니다. `OAUTH_STATE_DIR`을 설정하려면 먼저 해당 경로에 쓰기 가능한 영속 볼륨을 연결하세요. 여러 인스턴스가 별도 디스크를 쓰면 기록이 공유되지 않습니다. 1인용 단일 인스턴스를 권장합니다.

### 연결 해제 및 키 교체

1. AI 앱에서 커넥터를 제거하고 서버 프로세스를 중지하세요.
2. 원격의 `AUTH_SECRET`을 교체하면 서명한 OAuth 등록·토큰이 무효화됩니다. `OWNER_PASSWORD`만 바꾸면 기존 토큰은 유지됩니다.
3. 고정 키는 별도로 폐기합니다. 로컬 `.env`에서 삭제하고 원격 secrets에서도 삭제하세요. Fly에서는 `fly secrets unset MCP_STATIC_TOKEN -a <앱 이름>`을 사용합니다. setup에서 빈 값은 기존 원격 키를 유지합니다.
4. 네이버에서 해당 애플리케이션 비밀번호를 폐기합니다. 계정을 바꾸는 경우에도 기존 앱·키의 접근 권한부터 정리하세요.

## 구조

<p align="center">
  <img src="architecture.png" width="860" alt="AI 앱이 navermail-mcp 서버를 거쳐 네이버 메일에 IMAP으로 접속하는 구조">
</p>

원격에서 사용자가 연결을 승인하면 AI 앱이 OAuth 토큰을 받습니다. 서버는 `/mcp` 요청마다 토큰을 확인합니다. 고정 API 키 방식도 지원합니다. 로컬에서는 AI 앱이 같은 메일 처리 코드를 별도의 프로세스로 실행합니다.

### 요청 처리 방식

- IMAP 연결 하나를 계속 재사용하고, 끊기면 다음 요청에서 다시 연결합니다. 도구를 부를 때마다 새로 로그인하지 않습니다.
- 검색할 때마다 조건에 맞는 전체 UID 목록을 받습니다. 목록이 오름차순이면 정렬을 건너뛰고 현재 페이지의 요약만 한 번에 요청합니다. 휴지통 미리보기에서도 최신 예시와 가장 작은 UID의 메일을 함께 요청합니다.
- 본문은 BODYSTRUCTURE를 보고 텍스트 파트만 내려받습니다. 첨부파일까지 통째로 받지 않습니다.
- 여러 통을 옮길 때는 UID를 `1:300,305` 같은 범위로 묶어 최대 1,000통 단위로 요청합니다. MOVE와 UIDPLUS가 모두 없으면 이동을 차단합니다.
- 폴더 목록은 매번 조회합니다. 내부 경로 해석에 쓰는 목록만 5분간 캐시하며 개수 조회는 서버의 LIST-STATUS 지원 여부에 따라 달라집니다.
- 서명 키와 서버 주소가 유지되면 재시작 후에도 유효 기간이 남은 OAuth 토큰을 검증할 수 있습니다. IMAP 연결은 다음 요청에서 새로 만듭니다.

## 도구

| 도구 | 하는 일 | 종류 |
| --- | --- | --- |
| `list_folders` | 폴더 목록, 폴더별 전체·안 읽은 메일 수 | 읽기 |
| `search_emails` | 보낸 사람, 받는 사람, 제목, 본문, 날짜, 안 읽음, 중요, 크기로 검색 | 읽기 |
| `read_email` | 메일 한 통의 헤더, 본문, 첨부파일 목록 (읽음 상태는 그대로) | 읽기 |
| `preview_trash_by_search` | 조건에 맞는 메일 수와 예시를 미리 보기 | 읽기 |
| `trash_by_search` | 조건에 맞는 메일을 한꺼번에 휴지통으로 | 파괴적 |
| `move_to_trash` | 지정한 메일 한 통을 휴지통으로 | 파괴적 |
| `move_emails` | 일반 폴더로 이동. 휴지통에서 꺼낼 때는 full 필요 | 파괴적 |
| `undo_move` | 작업 번호로 확인된 이동만 되돌리기 | 파괴적 |
| `mark_emails` | 읽음/안 읽음, 별표 달기/떼기 | 쓰기 |

지원 범위에는 다음 제한이 있습니다.

- **영구 삭제:** 휴지통 이동까지만 합니다.
- **메일 보내기, 임시저장:** 지원하지 않습니다.

도구의 `readOnlyHint`와 `destructiveHint`는 힌트입니다. 실제 승인 화면은 AI 앱의 정책과 사용자 설정에 따라 다릅니다. 쓰기 도구의 자동 승인을 끄고 대상과 목적지를 확인하세요.

### 안전하게 정리하고 되돌리기

- 검색 범위는 기본 받은메일함 한 곳입니다. 전체 메일함은 폴더별로 검색합니다. 여러 조건은 모두 충족해야 합니다. 날짜는 IMAP 내부 날짜 기준이며, 표시한 발신 날짜와 다를 수 있습니다. 정렬은 UID 내림차순입니다. 다음 페이지는 같은 조건에 `cursor=nextCursor`를 사용합니다. 새 메일로 인한 중복을 줄이지만 검색 중 상태 변경까지 고정하지는 않습니다.
- UID로 변경할 때 검색 결과의 `folder`와 `uidValidity`가 필요합니다. 여러 통을 휴지통에 보낼 때는 `preview_trash_by_search`에 조건을 전달합니다. 특정 메일들을 지정할 때는 `selectedUids`, `folder`, `uidValidity`를 함께 전달합니다. 전체 일치 경고, 폴더, 건수와 샘플을 확인한 뒤에만 승인하세요.
- 승인 후 5분 이내에 `trash_by_search`에 동일한 조건, `expectedCount`, `previewToken`을 전달합니다. 서명된 토큰은 대상의 동일성을 검증합니다. 사람의 승인은 앱에서 받아야 합니다. 대상·폴더 세대가 달라지면 다시 미리보세요.
- 변경 응답에서 `confirmed`만 처리 확인된 수입니다. `partial`·`unknown`은 자동으로 반복하지 마세요. `notFound`, `unknown`, `notAttempted`와 실제 폴더를 먼저 확인하세요. 네이버 서버에서 대상별 이동 결과를 주지 않는 경우에도 확인 불가로 표시됩니다.
- `canUndo=true`인 경우 15분 이내에 “방금 이동한 메일을 원래 폴더로 되돌려 줘”라고 요청합니다. `undo_move`는 `operationId`로 목적지 UID가 확인된 메일만 복구합니다. 최근 100개 복구 기록을 프로세스 메모리에 보관하므로 재시작·인스턴스 변경 시 사라집니다. 한 번 요청하면 기록이 소비되며, 메일이나 폴더 세대가 바뀌면 중단될 수 있습니다. 플래그 변경은 복구 대상에서 제외됩니다.
- `read_email`은 첨부파일 목록만 제공합니다. 긴 본문은 `nextStartChar`를 `startChar`로 넘겨 이어 읽습니다. `downloadLimited`가 참이면 1MiB 다운로드 제한에 도달해 원문 일부가 없을 수 있습니다.
- 0.2의 성공 응답은 `structuredContent`와 JSON 텍스트를 제공합니다. `list_folders`는 `{folders: [...]}` 형태로 변경됐습니다.

## 개발

[평가 시나리오와 측정 방법](evaluation.md)을 참고하세요. 실제 클라이언트의 승인 UI와 네이버 서버 동작은 전용 테스트 계정으로 확인해야 합니다.

```bash
npm ci
npm run check      # 타입 검사, 테스트, 빌드
npm run benchmark  # 가짜 메일함의 검색 및 직렬화 시간
npm test           # 실제 네이버 계정 없이 가짜 IMAP으로 테스트
npm run typecheck
npm run pack:cli   # npm 공개 패키지 mcp-navermail 생성 (release/mcp.tgz)
node scripts/smoke-cli.mjs  # 임시 폴더에서 패키지 설치 및 업데이트 확인
npm run dev        # .env를 채운 뒤 로컬 HTTP 서버 실행
```

```
src/
  config.ts       환경 변수 검증
  env.ts          프로젝트 폴더의 .env 읽기
  setup/          설정 안내 (npm run setup, npm run deploy)
  mail/pool.ts    IMAP 연결 재사용, 재연결
  mail/service.ts 검색, 읽기, 이동, 플래그
  mail/body.ts    본문 파트 선택, HTML → 텍스트
  mcp/server.ts   MCP 도구 정의
  auth/oauth.ts   OAuth 인가 서버 (DCR, CIMD, PKCE)
  http/app.ts     Hono 앱 (/mcp, OAuth 엔드포인트)
  index.ts        HTTP 서버 진입점
  stdio.ts        로컬 stdio 진입점
```
