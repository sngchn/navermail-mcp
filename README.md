# navermail-mcp

네이버 메일을 AI 앱에서 말로 정리할 수 있게 해 주는 MCP 서버입니다.

<p>
  <img src="docs/apps/claude.png" height="32" alt="Claude">
  <img src="docs/apps/claude-duet-logo.png" height="32" alt="Claude Duet">
  <img src="docs/apps/claude-code.png" height="32" alt="Claude Code">
  <img src="docs/apps/chatgpt-dots-logo.png" height="32" alt="ChatGPT dots">
  <img src="docs/apps/meta-muse-logo.png" height="32" alt="Meta Muse">
  <img src="docs/apps/cursor.png" height="32" alt="Cursor">
</p>

## 이렇게 쓸 수 있어요

아래 대화는 모두 지어낸 예시입니다. 메일과 이름은 실제가 아닙니다.

### 1. 메일을 찾아서 별표를 달고 폴더로 옮기기

<img src="docs/demo-star.png" width="640" alt="주문 메일을 찾아 별표를 달고 중요 폴더로 옮기는 예시 대화">

"지난주에 온 책방마루 주문 메일"처럼 보낸 사람과 날짜로 말하면 해당 메일을 찾아 줍니다. 찾은 메일에 별표를 달거나 떼고, 원하는 폴더로 옮길 수 있습니다.

- 보낸 사람, 제목, 본문, 날짜로 메일 검색 (`search_emails`)
- 별표 달기·떼기 (`mark_emails`)
- 받은메일함, 중요 같은 폴더 사이 이동 (`move_emails`). 잘못 옮겼으면 `undo_move`로 되돌립니다
- 필요한 권한: 일반 정리(`organize`)

### 2. 광고 메일을 한 번에 휴지통으로 보내기

<img src="docs/demo-trash.png" width="640" alt="광고 메일을 미리 보여 주고 확인을 받은 뒤 휴지통으로 옮기는 예시 대화">

조건에 맞는 메일을 여러 통 지울 때는 바로 옮기지 않습니다. 몇 통인지와 어떤 메일인지 먼저 보여 주고, 확인을 받은 뒤에 휴지통으로 옮깁니다.

- 조건에 맞는 메일 수와 예시 미리 보기 (`preview_trash_by_search`)
- 미리 본 개수와 같을 때만 한꺼번에 휴지통으로 이동 (`trash_by_search`)
- 메일 한 통만 지울 때는 `move_to_trash`
- 영구 삭제는 하지 않습니다. 휴지통에서 다시 꺼낼 수 있습니다
- 필요한 권한: 휴지통 포함(`full`)

### 3. 안 읽은 메일 중 챙길 것만 골라 보기

<img src="docs/demo-unread.png" width="640" alt="안 읽은 메일 중 챙길 것을 골라 주고 읽음 처리하는 예시 대화">

안 읽은 메일을 훑어보고 단수 안내나 카드 명세서처럼 챙겨야 할 메일만 추려 줍니다. 본문을 읽어도 읽음 상태는 바뀌지 않아서, 읽음 처리할 메일은 직접 고를 수 있습니다.

- 안 읽은 메일, 기간으로 검색 (`search_emails`)
- 본문과 첨부파일 목록 읽기. 읽음 상태는 그대로 둡니다 (`read_email`)
- 읽음·안 읽음 표시 바꾸기 (`mark_emails`)
- 필요한 권한: 요약만 볼 때는 읽기 전용(`readonly`), 읽음 처리까지 하려면 일반 정리(`organize`)

## 특징

- 메일 검색, 읽기, 별표, 읽음 표시, 폴더 이동, 휴지통 이동
- 원격 연결은 Streamable HTTP와 호환되는 인증 방식이 필요합니다. Claude와 Claude Duet, ChatGPT dots는 로그인(OAuth)으로, Meta Muse는 API 키로 붙고, Cursor 같은 로컬 앱은 stdio로 붙습니다
- 내 서버에 내 애플리케이션 비밀번호로 띄워 쓰는 1인용 서버. 비밀번호를 남에게 맡기지 않습니다

## 시작하기 전에

**0.2부터 기본값은 읽기 전용입니다.** 위 대화에서 별표·이동은 정리 권한이, 휴지통 이동은 전체 권한이 필요합니다. 메일의 제목·본문 등 조회 결과는 연결한 AI 앱에 전달됩니다. 로컬 실행에서도 앱의 데이터 처리 설정을 확인하세요.

| 설정에서 고른 권한 | MAIL_ACCESS_MODE | 사용할 수 있는 도구 |
| --- | --- | --- |
| 읽기 전용 (기본) | `readonly` | 폴더·검색·읽기·미리보기 4개 |
| 일반 정리 | `organize` | 위 4개 + 표시·일반 이동·이동 복구 3개 |
| 휴지통 포함 | `full` | 위 7개 + 단건·일괄 휴지통 이동 2개 |

**기존 사용자**는 업데이트 후 `npm run setup`에서 권한을 선택하세요. 로컬은 다시 빌드하고 앱을 재시작합니다. 원격은 설정까지 반영해 재배포하고 쓰기 권한을 늘렸다면 OAuth 연결을 다시 승인하세요. 기존 0.1 OAuth 연결은 재인증이 필요할 수 있습니다. 고정 API 키는 서버에 설정한 권한 전체를 사용합니다.

## 빠른 시작

### 1. 네이버에서 준비

PC에서 아래 세 가지를 준비합니다. [네이버 공식 공지](https://help.naver.com/notice/noticeView.help?lang=ko&noticeNo=22533&serviceNo=30029)에 따라 2025년 6월 24일부터 2단계 인증과 애플리케이션 비밀번호가 모두 필수입니다.

1. 네이버 내정보 → 보안설정에서 **2단계 인증**을 켭니다.
2. 2단계 인증 관리에서 **애플리케이션 비밀번호**를 발급합니다. 네이버 계정의 일반 비밀번호는 입력하지 마세요.
3. 네이버 메일 → 환경설정 → POP3/IMAP 설정에서 **IMAP/SMTP 사용**을 켭니다.

### 2. 설치와 배포

Git과 Node.js 24를 권장합니다. 이 컴퓨터에서 서버를 실행할 수 있으면 로컬(stdio)을 고르세요. 웹·모바일에서 사용하려면 원격 서버가 필요합니다. Fly.io를 선택하면 인증 정보가 해당 앱의 secrets에 저장되며 이용료가 발생할 수 있습니다.

```bash
git clone https://github.com/sngchn/navermail-mcp.git
cd navermail-mcp
npm ci
npm run setup
```

`npm run setup`으로 설치를 진행합니다. 대화형 설치로 편하게 설치가 가능합니다.

- 원격 서버를 고르면 Fly.io 앱 생성, 비밀값 등록, 배포, 응답 확인까지 이어서 진행합니다.
- 비밀번호는 입력해도 화면에 나오지 않습니다. 네이버 로그인이 되는지 그 자리에서 확인할 수도 있습니다.
- 다시 실행하면 기존 값이 기본값으로 나옵니다. Fly에 이미 넣어 둔 비밀값은 Enter로 그대로 둘 수 있습니다.
- Fly 가입과 `fly auth login`은 직접 해야 합니다.

Fly.io에서 **코드만** 업데이트하려면 아래 명령을 실행합니다. `npm run deploy`는 로컬 설정을 동기화하지 않습니다. 설정 변경은 `npm run setup`으로 적용하세요. 로컬은 마지막 명령을 `npm run build`로 바꿉니다.

```bash
git pull && npm ci && npm run deploy
```

### 3. AI 앱에 연결

원격 주소는 `https://<앱 이름>.fly.dev/mcp` 입니다. 연결하면 승인 화면이 열리고, 설정할 때 정한 **연결 비밀번호**를 넣으면 끝납니다.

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
| 승인을 눌러도 화면이 그대로 | 예전 버전의 문제입니다. `git pull && npm ci && npm run deploy`로 다시 배포하세요 |
| 비밀번호가 틀렸다고 나옴 | 네이버 비밀번호가 아니라 `npm run setup`에서 정한 **연결 비밀번호**(`OWNER_PASSWORD`)입니다. 8번 틀리면 15분 동안 잠깁니다 |
| 로그에 `서버 주소(/)로 MCP 요청이 왔어요` | 커넥터 주소 끝에 `/mcp`를 붙이세요 |
| "이 앱의 연결 정보를 확인하지 못했어요" 또는 로그에 `토큰 거부` | `AUTH_SECRET`이 바뀌었을 수 있습니다. 커넥터를 지우고 다시 추가하세요 |
| 로그에 `[cimd] … 내장 사본을 써요` | 정상입니다. Claude 쪽이 서버의 요청을 막아서 내장 사본을 쓰는 것뿐입니다 |
| 연결은 됐는데 메일 도구가 실패 | 네이버 메일에서 IMAP을 켰는지, 애플리케이션 비밀번호가 맞는지 확인하세요. `npm run setup`에서 로그인 확인을 할 수 있습니다 |
| 처음 연결이 느림 | 쉬고 있던 서버가 깨어나는 데 몇 초 걸립니다. 잠시 뒤 다시 시도하세요 |

</details>

## 첫 연결 확인

아래 순서로 요청하면 변경 없이 연결을 확인할 수 있습니다.

1. “네이버 메일 폴더 이름만 보여 줘.”
2. “받은메일함에서 안 읽은 메일을 최근 등록순으로 3개 찾아 줘.”
3. “첫 번째 메일의 읽음 상태를 유지하고 본문만 요약해 줘.”

공개 `/healthz`는 HTTP 서버의 생존만 확인합니다. 인증 후 도구 목록이 보이는지, 실제로 폴더 조회와 검색까지 되는지 따로 확인하세요.

## 구조

<p align="center">
  <img src="docs/architecture.png" width="860" alt="AI 앱이 navermail-mcp 서버를 거쳐 네이버 메일에 IMAP으로 접속하는 구조">
</p>

- **원격 커넥터:** AI 앱이 처음 한 번 승인 화면에서 연결 비밀번호를 넣으면 서명된 토큰을 받습니다. 그 뒤로는 `/mcp`에 요청할 때마다 이 토큰을 확인합니다. Meta Muse처럼 로그인 화면이 없는 앱은 API 키를 씁니다.
- **메일 처리:** 서버는 IMAP 연결 하나를 계속 재사용해서 네이버 메일에 접속합니다. 네이버 비밀번호 대신 애플리케이션 비밀번호를 씁니다.
- **로컬 앱:** Claude Desktop이나 Cursor는 같은 코드를 내 컴퓨터에서 stdio로 실행합니다. 서버를 배포하지 않아도 됩니다.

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

일부러 넣지 않은 것도 있습니다.

- **영구 삭제:** 휴지통 이동까지만 합니다.
- **메일 보내기, 임시저장:** 첫 버전에는 없습니다.

도구의 `readOnlyHint`와 `destructiveHint`는 힌트입니다. 실제 승인 화면은 AI 앱의 정책과 사용자 설정에 따라 다릅니다. 쓰기 도구의 자동 승인을 끄고 대상과 목적지를 확인하세요.

### 안전하게 정리하고 되돌리기

- 검색 범위는 기본 받은메일함 한 곳입니다. 전체 메일함은 폴더별로 검색합니다. 여러 조건은 모두 충족해야 합니다. 날짜는 IMAP 내부 날짜 기준이며, 표시한 발신 날짜와 다를 수 있습니다. 정렬은 UID 내림차순입니다. 다음 페이지는 같은 조건에 `cursor=nextCursor`를 사용합니다. 새 메일로 인한 중복을 줄이지만 검색 중 상태 변경까지 고정하지는 않습니다.
- UID로 변경할 때 검색 결과의 `folder`와 `uidValidity`가 필요합니다. 여러 통을 휴지통에 보낼 때는 `preview_trash_by_search`에 조건을 전달합니다. 특정 메일들을 지정할 때는 `selectedUids`, `folder`, `uidValidity`를 함께 전달합니다. 전체 일치 경고, 폴더, 건수와 샘플을 확인한 뒤에만 승인하세요.
- 승인 후 5분 이내에 `trash_by_search`에 동일한 조건, `expectedCount`, `previewToken`을 전달합니다. 서명된 토큰은 대상의 동일성을 검증합니다. 사람의 승인은 앱에서 받아야 합니다. 대상·폴더 세대가 달라지면 다시 미리보세요.
- 변경 응답에서 `confirmed`만 처리 확인된 수입니다. `partial`·`unknown`은 자동으로 반복하지 마세요. `notFound`, `unknown`, `notAttempted`와 실제 폴더를 먼저 확인하세요. 네이버 서버에서 대상별 이동 결과를 주지 않는 경우에도 확인 불가로 표시됩니다.
- `canUndo=true`인 경우 15분 이내에 “방금 이동한 메일을 원래 폴더로 되돌려 줘”라고 요청합니다. `undo_move`는 `operationId`로 목적지 UID가 확인된 메일만 복구합니다. 최근 100개 복구 기록을 프로세스 메모리에 보관하므로 재시작·인스턴스 변경 시 사라집니다. 한 번 요청하면 기록이 소비되며, 메일이나 폴더 세대가 바뀌면 중단될 수 있습니다. 플래그 변경은 복구 대상에서 제외됩니다.
- `read_email`은 첨부파일 목록만 제공합니다. 긴 본문은 `nextStartChar`를 `startChar`로 넘겨 이어 읽습니다. `downloadLimited`가 참이면 1MiB 다운로드 제한에 도달해 원문 일부가 없을 수 있습니다.
- 0.2의 성공 응답은 `structuredContent`와 JSON 텍스트를 제공합니다. `list_folders`는 `{folders: [...]}` 형태로 변경됐습니다.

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
| `STRICT_REDIRECTS` | 선택 | 기본 true. 등록된 신뢰 목록 외의 redirect 주소 거부 |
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

배포 후 `https://<주소>/healthz`가 `{"ok":true}`를 돌려주면 HTTP 서버가 응답하는 상태입니다. 위의 첫 연결 확인도 진행하세요.

</details>

<details>
<summary>클라이언트별 차이</summary>

| 클라이언트 | 연결 방식 | 인증 | 쓰기 도구 확인 |
| --- | --- | --- | --- |
| Claude 웹·데스크톱·모바일, Claude Duet | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | 앱 설정에 따름 |
| Claude Code | 원격 또는 stdio | OAuth 또는 고정 토큰 헤더 | 권한 설정에 따름 |
| ChatGPT, dots | 원격 (Streamable HTTP) | OAuth (DCR 또는 CIMD) | 앱 설정에 따름 |
| Meta Muse | 원격 (Streamable HTTP) | API 키 (`MCP_STATIC_TOKEN`) | 앱 설정에 따름 |
| Meta Muse Code | 원격 | OAuth (`muse mcp login`) 또는 API 키 | 앱 설정에 따름 |
| Claude Desktop, Cursor (로컬) | stdio | 필요 없음 | 앱 설정에 따름 |

OAuth 2.1(PKCE S256), 동적 클라이언트 등록(DCR), Client ID Metadata Document(CIMD)를 모두 지원해서 위 앱들이 같은 서버에 붙을 수 있습니다.

</details>

## 구현 메모

- IMAP 연결 하나를 계속 재사용하고, 끊기면 다음 요청에서 다시 연결합니다. 도구를 부를 때마다 새로 로그인하지 않습니다.
- 검색은 UID만 먼저 받고, 현재 페이지에 필요한 메일만 FETCH 한 번으로 가져옵니다.
- 본문은 BODYSTRUCTURE를 보고 텍스트 파트만 내려받습니다. 첨부파일까지 통째로 받지 않습니다.
- 여러 통을 옮길 때는 UID를 `1:300,305` 같은 범위로 묶어 최대 1,000통 단위로 요청합니다. MOVE와 UIDPLUS가 모두 없으면 이동을 차단합니다.
- 폴더 목록은 매번 조회합니다. 내부 경로 해석에 쓰는 목록만 5분간 캐시하며 개수 조회는 서버의 LIST-STATUS 지원 여부에 따라 달라집니다.
- 토큰은 서명 방식이라 DB가 없어도 되고, 서버를 재시작해도 연결이 유지됩니다.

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

## 개발

[평가 시나리오와 측정 방법](docs/evaluation.md)을 참고하세요. 실제 클라이언트의 승인 UI와 네이버 서버 동작은 전용 테스트 계정으로 확인해야 합니다.

```bash
npm ci
npm run check      # 타입 검사, 테스트, 빌드
npm run benchmark  # 가짜 메일함의 검색 및 직렬화 시간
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

Claude, Claude Code, Cursor 로고는 [LobeHub Icons](https://github.com/lobehub/lobe-icons)(MIT)에서, Claude Duet, ChatGPT dots, Meta Muse 로고는 각 서비스의 공식 아이콘에서 가져왔습니다. 각 로고와 이름의 상표권은 해당 회사에 있습니다.
