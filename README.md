# navermail-mcp

네이버 메일을 AI 앱에서 말로 정리할 수 있게 해 주는 MCP 서버입니다.

<p>
  <img alt="Claude" src="https://img.shields.io/badge/Claude-D97757?style=flat-square">
  <img alt="Claude Duet" src="https://img.shields.io/badge/Claude_Duet-D97757?style=flat-square">
  <img alt="Claude Code" src="https://img.shields.io/badge/Claude_Code-D97757?style=flat-square">
  <img alt="ChatGPT dots" src="https://img.shields.io/badge/ChatGPT_dots-10A37F?style=flat-square">
  <img alt="Meta Muse" src="https://img.shields.io/badge/Meta_Muse-0866FF?style=flat-square">
  <img alt="Cursor" src="https://img.shields.io/badge/Cursor-111111?style=flat-square">
</p>

<p align="center">
  <img src="docs/demo-star.png" width="640" alt="주문 메일을 찾아 별표를 달고 중요 폴더로 옮기는 예시 대화">
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/demo-trash.png" alt="광고 메일을 미리 보여 주고 확인을 받은 뒤 휴지통으로 옮기는 예시 대화"></td>
    <td width="50%"><img src="docs/demo-unread.png" alt="안 읽은 메일 중 챙길 것을 골라 주고 읽음 처리하는 예시 대화"></td>
  </tr>
  <tr>
    <td align="center"><sub>여러 메일은 먼저 보여 주고, 확인받은 뒤에 옮겨요</sub></td>
    <td align="center"><sub>안 읽은 메일 중 챙길 것만 골라요</sub></td>
  </tr>
</table>

<p align="center"><sub>예시 대화입니다. 메일과 이름은 지어낸 내용이에요.</sub></p>

- 메일 검색, 읽기, 별표, 읽음 표시, 폴더 이동, 휴지통 이동
- 원격 MCP를 지원하는 앱이면 연결됩니다. Claude와 Claude Duet, ChatGPT dots는 로그인(OAuth)으로, Meta Muse는 API 키로 붙고, Cursor 같은 로컬 앱은 stdio로 붙습니다
- 내 서버에 내 애플리케이션 비밀번호로 띄워 쓰는 1인용 서버. 비밀번호를 남에게 맡기지 않습니다

## 빠른 시작

### 1. 네이버에서 준비

1. 네이버 메일 → 환경설정 → POP3/IMAP 설정에서 **IMAP/SMTP 사용**을 켭니다.
2. 네이버 내정보 → 보안설정 → 2단계 인증 → **애플리케이션 비밀번호**를 하나 만듭니다. 서버는 진짜 비밀번호 대신 이 값으로 접속하고, 지우면 접근이 바로 끊깁니다.

### 2. 설치와 배포

```bash
git clone https://github.com/sngchn/navermail-mcp.git
cd navermail-mcp
npm install
npm run setup
```

`npm run setup`으로 설치를 진행합니다. 대화형 설치로 편하게 설치가 가능합니다.

- 원격 서버를 고르면 Fly.io 앱 생성, 비밀값 등록, 배포, 응답 확인까지 이어서 진행합니다.
- 비밀번호는 입력해도 화면에 나오지 않습니다. 네이버 로그인이 되는지 그 자리에서 확인할 수도 있습니다.
- 다시 실행하면 기존 값이 기본값으로 나옵니다. Fly에 이미 넣어 둔 비밀값은 Enter로 그대로 둘 수 있습니다.
- Fly 가입과 `fly auth login`은 직접 해야 합니다.

코드를 업데이트한 뒤에는 이것만 하면 됩니다.

```bash
git pull && npm install && npm run deploy
```

### 3. AI 앱에 연결

주소는 `https://<앱 이름>.fly.dev/mcp` 입니다. 연결하면 승인 화면이 열리고, 설정할 때 정한 **연결 비밀번호**를 넣으면 끝납니다.

| 앱 | 연결 방법 |
| --- | --- |
| Claude 웹·데스크톱·모바일 | 설정 → 커넥터 → 커스텀 커넥터 추가 |
| Claude Duet | claude.ai에서 커넥터를 추가하면 Claude Duet에서도 그대로 씁니다 |
| Claude Code | `claude mcp add --transport http naver-mail https://<앱 이름>.fly.dev/mcp` 후 `/mcp`에서 로그인 |
| ChatGPT, dots | 커스텀 MCP 서버로 추가하고 플러그인으로 만듭니다. 인증은 OAuth |
| Meta Muse | 서버 주소를 주며 연결해 달라고 하고, API 키는 Muse의 비밀값 입력란에 넣습니다. 키는 `npm run setup`에서 만들 수 있습니다 |
| Claude Desktop, Cursor (로컬) | 아래 [내 컴퓨터에서만 쓰기](#내-컴퓨터에서만-쓰기) 참고 |

Claude 데스크톱 앱에서 승인한 뒤 연결이 안 되면 브라우저의 claude.ai에서 연결해 보세요. 웹에서 연결해도 앱과 모바일에 그대로 반영됩니다.

<details>
<summary>연결이 안 될 때</summary>

먼저 `https://<앱 이름>.fly.dev/`를 브라우저로 열어 봅니다. 서버가 켜져 있으면 커넥터에 넣을 주소가 보입니다. 로그는 `fly logs -a <앱 이름>`으로 확인합니다.

| 증상 | 확인할 것 |
| --- | --- |
| 승인을 눌러도 화면이 그대로 | 예전 버전의 문제입니다. `git pull && npm install && npm run deploy`로 다시 배포하세요 |
| 비밀번호가 틀렸다고 나옴 | 네이버 비밀번호가 아니라 `npm run setup`에서 정한 **연결 비밀번호**(`OWNER_PASSWORD`)입니다. 8번 틀리면 15분 동안 잠깁니다 |
| 로그에 `서버 주소(/)로 MCP 요청이 왔어요` | 커넥터 주소 끝에 `/mcp`를 붙이세요 |
| "이 앱의 연결 정보를 확인하지 못했어요" 또는 로그에 `토큰 거부` | `AUTH_SECRET`이 바뀌었을 수 있습니다. 커넥터를 지우고 다시 추가하세요 |
| 로그에 `[cimd] … 내장 사본을 써요` | 정상입니다. Claude 쪽이 서버의 요청을 막아서 내장 사본을 쓰는 것뿐입니다 |
| 연결은 됐는데 메일 도구가 실패 | 네이버 메일에서 IMAP을 켰는지, 애플리케이션 비밀번호가 맞는지 확인하세요. `npm run setup`에서 로그인 확인을 할 수 있습니다 |
| 처음 연결이 느림 | 쉬고 있던 서버가 깨어나는 데 몇 초 걸립니다. 잠시 뒤 다시 시도하세요 |

</details>

## 도구

| 도구 | 하는 일 | 종류 |
| --- | --- | --- |
| `list_folders` | 폴더 목록, 폴더별 전체·안 읽은 메일 수 | 읽기 |
| `search_emails` | 보낸 사람, 받는 사람, 제목, 본문, 날짜, 안 읽음, 중요, 크기로 검색 | 읽기 |
| `read_email` | 메일 한 통의 헤더, 본문, 첨부파일 목록 (읽음 상태는 그대로) | 읽기 |
| `preview_trash_by_search` | 조건에 맞는 메일 수와 예시를 미리 보기 | 읽기 |
| `trash_by_search` | 조건에 맞는 메일을 한꺼번에 휴지통으로 | 파괴적 |
| `move_to_trash` | 지정한 메일을 휴지통으로 | 파괴적 |
| `move_emails` | 다른 폴더로 이동 (휴지통에서 되돌리기 포함) | 쓰기 |
| `mark_emails` | 읽음/안 읽음, 별표 달기/떼기 | 쓰기 |

일부러 넣지 않은 것도 있습니다.

- **영구 삭제:** 휴지통 이동까지만 합니다.
- **메일 보내기, 임시저장:** 첫 버전에는 없습니다.

읽기 도구에는 `readOnlyHint`, 휴지통 도구에는 `destructiveHint`가 붙어 있어서 클라이언트가 실행 전에 확인을 받습니다.

## 내 컴퓨터에서만 쓰기

서버를 배포하지 않고 Claude Desktop, Claude Code, Cursor에서만 쓸 수도 있습니다. `npm run setup`에서 "내 컴퓨터에서만 쓰기"를 고르면 빌드까지 하고 아래 설정을 경로까지 채워서 보여 줍니다.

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

## 설정

`npm run setup`이 채워 주는 값입니다. 직접 쓰려면 `.env.example`을 `.env`로 복사하면 됩니다. 이미 설정된 환경 변수가 있으면 `.env`보다 우선합니다.

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `NAVER_EMAIL` | 필수 | 네이버 메일 주소 |
| `NAVER_APP_PASSWORD` | 필수 | 애플리케이션 비밀번호 |
| `PUBLIC_URL` | 원격 | 외부 접속 주소. 예: `https://my-naver-mail.fly.dev` |
| `AUTH_SECRET` | 원격 | 토큰 서명용 비밀값 (`openssl rand -base64 48`) |
| `OWNER_PASSWORD` | 원격 | 승인 화면에서 넣는 연결 비밀번호, 10자 이상 |
| `MCP_STATIC_TOKEN` | 선택 | OAuth 대신 API 키(Bearer 헤더)로 연결할 때, 32자 이상. Meta Muse 등 |
| `TRASH_FOLDER` | 선택 | 휴지통 폴더를 자동으로 못 찾을 때 이름 지정 |
| `STRICT_REDIRECTS` | 선택 | `true`면 Claude·ChatGPT·로컬 외의 redirect 주소 거부 |
| `EXTRA_REDIRECT_URIS` | 선택 | 추가로 허용할 redirect 주소 (쉼표로 구분) |
| `DISPLAY_TIMEZONE` | 선택 | 날짜 표시 시간대, 기본값 `Asia/Seoul` |

<details>
<summary>Fly.io 말고 다른 곳에 배포하기</summary>

IMAP은 일반 TCP 연결이 필요해서 Node가 계속 떠 있는 곳이어야 합니다. Vercel, Cloudflare Workers 같은 서버리스에서는 동작하지 않습니다.

**Fly.io 수동 배포**

```bash
fly launch --no-deploy
fly secrets set NAVER_EMAIL=... NAVER_APP_PASSWORD=... \
  PUBLIC_URL=https://<앱 이름>.fly.dev AUTH_SECRET="$(openssl rand -base64 48)" OWNER_PASSWORD=...
fly deploy -a <앱 이름>
```

**Render:** Docker 기반 Web Service로 만들고 Environment에 위 값을 넣습니다. `PUBLIC_URL`은 Render가 준 `https://...onrender.com` 주소입니다.

**VPS**

```bash
docker build -t navermail-mcp .
docker run -d --restart unless-stopped -p 127.0.0.1:8787:8787 --env-file .env navermail-mcp
```

앞에 Caddy나 Nginx로 HTTPS를 붙여야 합니다. OAuth는 HTTPS 주소에서만 동작합니다.

배포 후 `https://<주소>/healthz`가 `{"ok":true}`를 돌려주면 준비된 상태입니다.

</details>

<details>
<summary>클라이언트별 차이</summary>

| 클라이언트 | 연결 방식 | 인증 | 쓰기 도구 확인 |
| --- | --- | --- | --- |
| Claude 웹·데스크톱·모바일, Claude Duet | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | 파괴적 도구는 실행 전 확인 |
| Claude Code | 원격 또는 stdio | OAuth 또는 고정 토큰 헤더 | 권한 설정에 따름 |
| ChatGPT, dots | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | `readOnlyHint`가 없는 도구는 확인 |
| Meta Muse | 원격 (Streamable HTTP) | API 키 (`MCP_STATIC_TOKEN`) | 앱 설정에 따름 |
| Meta Muse Code | 원격 | OAuth (`muse mcp login`) 또는 API 키 | 앱 설정에 따름 |
| Claude Desktop, Cursor (로컬) | stdio | 필요 없음 | 앱 설정에 따름 |

OAuth 2.1(PKCE S256), 동적 클라이언트 등록(DCR), Client ID Metadata Document(CIMD)를 모두 지원해서 위 앱들이 같은 서버에 붙을 수 있습니다.

</details>

## 구현 메모

- IMAP 연결 하나를 계속 재사용하고, 끊기면 다음 요청에서 다시 연결합니다. 도구를 부를 때마다 새로 로그인하지 않습니다.
- 검색은 UID만 먼저 받고, 현재 페이지에 필요한 메일만 FETCH 한 번으로 가져옵니다.
- 본문은 BODYSTRUCTURE를 보고 텍스트 파트만 내려받습니다. 첨부파일까지 통째로 받지 않습니다.
- 여러 통을 옮길 때는 UID를 `1:300,305` 같은 범위로 묶어 MOVE 한 번으로 처리합니다.
- 폴더 목록과 개수는 LIST-STATUS 한 번으로 받고 5분 동안 캐시합니다.
- 토큰은 서명 방식이라 DB가 없어도 되고, 서버를 재시작해도 연결이 유지됩니다.

## 보안

- 네이버 비밀번호 대신 애플리케이션 비밀번호를 씁니다. 비밀번호와 토큰은 로그에 남기지 않습니다.
- `/mcp`는 토큰 없이 부르면 401을 돌려줍니다. 승인 화면은 연결 비밀번호로만 통과하고, 여러 번 틀리면 15분 동안 막힙니다.
- 승인 화면에 승인 후 이동할 주소가 표시됩니다. Claude, ChatGPT, 로컬이 아닌 주소면 경고가 뜹니다. 직접 시작한 연결이 아니면 비밀번호를 넣지 마세요.
- 일괄 휴지통 이동은 미리 본 개수와 지금 개수가 같을 때만 실행되고, 한 번에 최대 10,000통입니다. 조건 없이 폴더 전체를 비울 수는 없습니다.
- `AUTH_SECRET`을 바꾸면 그동안 발급한 토큰이 모두 무효가 되어 다시 연결해야 합니다.
- 1인용 서버라 한 번 쓴 refresh 토큰 기록은 메모리에만 둡니다. 서버가 재시작되면 이 기록은 사라집니다.

## 개발

```bash
npm install
npm test           # 실제 네이버 계정 없이 가짜 IMAP으로 테스트
npm run typecheck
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

## 라이선스

MIT
