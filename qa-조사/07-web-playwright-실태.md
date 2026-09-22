# 07 — heymoa-web 의 Playwright 실태와, 진짜 백엔드로 돌리려면 고칠 것

조사일 2026-09-17. 코드만 읽었다. **아무것도 실행하지 않았다** — 「돌려 봤다」는 문장은
이 문서에 없다. 표시는 `[확인]`(파일에서 읽음) · `[추정]`(읽은 것에서 유도) ·
`[확인 못 함]`(코드에 없어서 모름).

기준 경로는 전부 절대경로. web 은 `/Users/kms/Desktop/heymoa/heymoa-web`,
랩은 `/Users/kms/Desktop/heymoa/heymoa-lab`, server 는 `/Users/kms/Desktop/heymoa/heymoa-server`.

---

## 1. 지금 있는 Playwright 테스트 전수 `[확인]`

`e2e/` 에 spec 7개, `test(` 호출 **69건**. `skip`·`only`·`fixme` 는 **0건**.

| 파일 | 줄 | test | 덮는 것 |
|---|---:|---:|---|
| `e2e/smoke.spec.ts` | 2274 | **50** | 거의 전부. MSW 서비스워커 등록, 워크스페이스 화면, 외부 뷰어 전사, 모바일 독/가로모드, 챗 SSE 스트림(재개·중지·승인 카드·스크롤·마크다운), 노트 생성→시작→중지→재개→종료, 누적 시간, 목 OAuth 왕복, 셸 기하(design.pen), 탭 전환, 화자 지정 9건, 임시 참여자 |
| `e2e/meeting-review.spec.ts` | 123 | 4 | 회의 뒤 검토 화면 — 항목 수정·제안 선택·확정, 좁은 화면 가로 넘침 |
| `e2e/proposals.spec.ts` | 123 | 5 | 맥락 후보 레일 (REST 스냅샷 · WS 이벤트 · 500 실패 노트) |
| `e2e/synthetic-ledger-rail.spec.ts` | 112 | 5 | server 가 실제로 적재한 원장 픽스처(`lib/notes/proposals/__fixtures__/synthetic-ledger-snapshot.json`)를 화면에 그리기 |
| `e2e/chat-turn-stream.spec.ts` | 107 | 2 | 턴 스트림 인수조건 둘 (중간 재개 → `message_end`, 중지 → `turn_cancelled` 뒤 히스토리) |
| `e2e/landing.spec.ts` | 85 | 2 | 랜딩 스크롤 리빌 — jsdom 에 `IntersectionObserver` 가 없어 vitest 가 못 지나는 경로 |
| `e2e/live-partial.spec.ts` | 67 | 1 | partial/final 프레임 — 확정·미확정 토막이 동시에 보이고 final 이 걷는가 |

**실행 명령**: `pnpm test:e2e` = `playwright test` (`package.json:21`). CI 는 없다 —
`.github` 디렉터리가 **없다** `[확인]`. 머지 전 게이트는 문서에만 있다
(`docs/issues/APP-557-.../plan.md:10`: `pnpm test:run && pnpm lint && pnpm typecheck && pnpm build && pnpm test:e2e`).

기억해 둘 점:

- **테스트가 목 DB 의 ULID 를 하드코딩한다** `[확인]`. `01K0000000000`(워크스페이스),
  `01K0000000002`·`01K0000000005`·`01K0000000006`·`01K0000000007`·`01K0000000009`·
  `01K0000000020`·`01K0000000022`·`01K0000000028`·`01K0000000920`. 원본은 `lib/mocks/db.ts`(129 KB).
- **한국어 접근성 이름으로 찾는다** `[확인]` — `getByRole("button", { name: "회의 시작" })` 등.
  이건 목/실서버와 무관하므로 그대로 산다.
- 목 스트림 배속 노브 `localStorage.mockChatSpeed = "40"` 을 `beforeEach` 로 심는다
  (`e2e/smoke.spec.ts:19-23`). **실서버에는 이 노브가 없다.**
- `setViewportSize` 를 smoke 에서 5회 쓴다 — 375 폭 모바일 검사.

---

## 2. MSW 배선 `[확인]`

### 어디서 켜지나

| 단계 | 파일:줄 |
|---|---|
| 스위치 | `lib/mocks/enable-mocking.ts:4` — `process.env.NEXT_PUBLIC_API_MOCKING === "enabled"` |
| 워커 기동 | `lib/mocks/enable-mocking.ts:12-16` — `import("@/lib/mocks/browser")` → `worker.start({ onUnhandledRequest: "bypass" })` |
| 워커 정의 | `lib/mocks/browser.ts:5` — `setupWorker(...handlers)` |
| 핸들러 묶음 | `lib/mocks/handlers.ts:12-33` — refresh·logout 목 + `meetingFlowHandlers` + `projectTaskHandlers` + `restHandlers` + `chatSseHandlers` + `transcriptionWebSocketHandler` |
| React 게이트 | `components/mocks/mock-provider.tsx` — `ready` 가 될 때까지 **`null` 을 렌더**. 3초 타임아웃 |
| 트리 위치 | `app/providers.tsx:54-63` |
| 서비스워커 파일 | `public/mockServiceWorker.js` (`package.json:70-74` 의 `msw.workerDirectory`) |

규모: `lib/mocks/` 전체 **12,521 줄**, `http.*` 핸들러 정의 **69건**,
그중 `rest-handlers.ts` 하나가 48건. WebSocket 은 `lib/mocks/websocket-handler.ts:20`
의 `ws.link(/\/ws\/transcriptions$/)` 하나가 STOMP 프레임까지 손으로 만든다.

### 어떻게 끄나

`NEXT_PUBLIC_API_MOCKING=disabled` (또는 아무 값). **이미 있는 스위치다.**
`.env.example:18` 에 「실제 서버에 붙을 때는 disabled 여야 합니다」라고 적혀 있다.

- `.env` → `disabled` `[확인]`
- `.env.local` → **`enabled`** `[확인]` — 개발자 노트북 기본값. `.env.local` 이 `.env` 를 이긴다.
- `playwright.config.ts:30` 이 webServer 에 `NEXT_PUBLIC_API_MOCKING: "enabled"` 를 **명시**한다.
  Next 는 이미 있는 `process.env` 를 `.env*` 로 덮지 않으므로 이 값이 이긴다 `[추정]`.

🔴 **`NEXT_PUBLIC_` 은 빌드/번들 시점에 리터럴로 박힌다.** `next dev` 는 매 요청 컴파일이라
프로세스 환경변수로 충분하지만, `next build` 로 구운 뒤에는 다시 구워야 바뀐다
(`.env.example:5-6`, `heymoa-lab/config.py:70`, `deploy-keys.txt:32-33`).

### 끄면 무엇이 깨지나 — 코드에 박힌 분기 6곳 `[확인]`

| 파일:줄 | 목일 때 | 끄면 |
|---|---|---|
| `lib/auth/server.ts:27` | SSR 사용자로 `MOCK_USER` 를 **무조건** 반환 | `/v1/users/me` 를 쿠키로 실제 호출. 쿠키 없으면 `null` → 로그인 안 된 화면 |
| `lib/workspace/prefetch.ts:27` | SSR prefetch 를 **건너뛰고 빈 스냅샷** | 실제 SSR prefetch 가 돈다 (`getServerApiRequestOptions`) |
| `proxy.ts:84` | proxy 를 **즉시 통과**, 선행 갱신 안 함 | `refresh_token` 쿠키를 보고 `POST {apiBase}/v1/auth/refresh` 를 SSR 앞에서 부른다 |
| `components/transcription/recording-provider.tsx:242-249` (`getWebSocketUrl`) | WS 를 `location.host` 로 → MSW `ws.link` 가 가로챔 | `NEXT_PUBLIC_API_BASE_URL` 의 `http`→`ws` 치환 + `/ws/transcriptions` |
| `lib/notes/note-topic-client.ts:20-28` (`getNoteTopicWebSocketUrl`) | 같음 | 같음 |
| `lib/transcription/socket.ts:155` | 백프레셔 검사(`bufferedAmount > 96_000`)를 **끈다** | 백프레셔가 실제로 작동 |
| `components/settings/workspace-integrations-settings.tsx:82` | Linear·GitHub 연결을 `/mock-oauth` 로 보냄 | 진짜 OAuth authorize 로 최상위 이동 |

정리: **끄면 목 DB 의 시드가 통째로 사라진다.** 위 69건 중 하드코딩 ULID 를 쓰는 테스트
(proposals 5 · synthetic-ledger 5 · live-partial 1 · meeting-review 4 · smoke 의 다수)는
그 데이터가 실서버에 없으므로 **전부 404/빈 화면**이 된다 `[추정]`.

### 진짜 백엔드로 돌리는 스위치가 이미 있나

**절반만.** `NEXT_PUBLIC_API_MOCKING=disabled` + `NEXT_PUBLIC_API_BASE_URL=<주소>` 두 개면
web 은 실서버를 본다 `[확인]`. 랩이 이미 그렇게 쓴다 —
`heymoa-lab/compose.yml:508-509` 가 `WEB_API_MOCKING:-disabled` 를 기본으로 박아 두고,
`./lab set N WEB_API_MOCKING=enabled` 로 **일부러** 목을 볼 수 있다 (`결정사항.md:1881-1882`).

없는 것: **Playwright 쪽에 그 스위치가 없다.** `playwright.config.ts` 는 `enabled` 를
하드코딩하고, projects 가 chromium 하나뿐이라 「목 판 / 실서버 판」을 가를 자리가 없다.
`e2e/` 안에 `8080`·`API_BASE`·`MOCKING` 문자열은 **0건** `[확인]`.

참고: `e2e/proposals.spec.ts:5-7` 이 「실서버 판은 `integration-proposals.spec.ts` 에 있고」
라고 적지만 **그 파일은 존재하지 않는다** `[확인]` — 주석이 낡았다.

---

## 3. `playwright.config.ts` 전문 분석 `[확인]`

파일은 **33줄**이 전부다.

| 항목 | 값 | 줄 |
|---|---|---|
| `testDir` | `./e2e` | 10 |
| `fullyParallel` | `true` | 11 |
| `forbidOnly` | `Boolean(process.env.CI)` | 12 |
| `retries` | **0** | 13 |
| `reporter` | `"list"` | 14 |
| `use.baseURL` | **`http://localhost:3100`** | 16 |
| `use.trace` | `"retain-on-failure"` | 17 |
| `use.video` | **없음** (Playwright 기본 `off`) | — |
| `use.screenshot` | **없음** (기본 `off`) | — |
| `use.launchOptions.args` | 아래 참조 | 18-23 |
| `projects` | `[{ name: "chromium", use: devices["Desktop Chrome"] }]` — **하나** | 25 |
| `webServer.command` | `pnpm dev --port 3100` (`next dev`, 프로덕션 빌드 아님) | 27 |
| `webServer.url` | `http://localhost:3100` | 28 |
| `webServer.reuseExistingServer` | `!process.env.CI` | 29 |
| `webServer.env` | `{ NEXT_PUBLIC_API_MOCKING: "enabled" }` | 30 |
| `webServer.timeout` | `120_000` | 31 |
| 전역 `timeout` / `expect.timeout` | **없음** — Playwright 기본 30s / 5s `[추정]` | — |
| `workers` · `outputDir` · `globalSetup` · `storageState` | **없음** | — |

### 가짜 마이크 플래그 — **이미 있다** `[확인]`

`playwright.config.ts:18-23`, 정확한 이름 그대로:

```
--use-fake-device-for-media-stream
--use-fake-ui-for-media-stream
```

**없는 것**: `--use-file-for-fake-audio-capture=<path>`. 즉 지금은
Chrome 이 만드는 **1kHz 비프 톤**이 들어간다 `[추정]`. 실제 wav 를 물릴 수 없다.

포트 3100 을 쓰는 이유는 주석(`playwright.config.ts:7`)에 있다 — 개발 중인 3000 서버를 안 죽이려고.
**이게 아래 §7 의 CORS 막힘을 만든다.**

---

## 4. 인증

### web 이 쿠키를 어떻게 읽나

**web 은 쿠키를 읽지 않는다 — 브라우저가 붙여 보낸다.** 쿠키는 HttpOnly 이고
(`heymoa-server/src/main/resources/application.yml:66`), 클라이언트 코드는
`credentials: "include"` 로 부를 뿐이다 (`lib/auth/api.ts:51,65`).

쿠키 이름을 실제로 다루는 곳은 SSR/proxy 둘뿐이다:

| 쓰는 곳 | 파일:줄 | 무엇 |
|---|---|---|
| 이름 상수 | `lib/auth/cookies.ts:1-2` | `ACCESS_TOKEN_COOKIE_NAME = "access_token"`, `REFRESH_TOKEN_COOKIE_NAME = "refresh_token"` |
| 이름 목록 | `lib/auth/cookies.ts:5-8` | `AUTH_COOKIE_NAMES` |
| 도메인 | `lib/auth/cookies.ts:37-38` | `process.env.AUTH_COOKIE_DOMAIN ?? ".heymoa.app"` |
| proxy 읽기 | `proxy.ts:56,62` | `request.cookies.get(REFRESH_TOKEN_COOKIE_NAME / ACCESS_TOKEN_COOKIE_NAME)` |
| proxy 삭제 | `proxy.ts:70-76` | 목록을 돌며 `cookies.delete` |
| SSR 통째 전달 | `lib/auth/server.ts:18-23` | `cookieStore.getAll()` 을 전부 `Cookie:` 헤더로 |

🔴 **쿠키 이름은 하드코딩이다.** `const` 이고 env 가 아니다 (`lib/auth/cookies.ts:1-2`).
**도메인만** env(`AUTH_COOKIE_DOMAIN`)다. 랩이 이 사실을 이미 문서화했다 —
`heymoa-lab/compose.yml:510-520`: server 는 환경마다 `access_token_env-001` 로 심는데
web 의 `proxy.ts` 는 `refresh_token` 만 찾으므로 **랩에서 SSR 선행 갱신 경로가 한 번도 안 돈다.**
로그인 자체는 된다(Set-Cookie 를 그대로 흘려보내므로).

access token 이 아니라 **refresh token 유무**가 proxy 동작을 정한다
(`proxy.ts:56-64`): refresh 쿠키가 없으면 `shouldRefreshBeforeSsr` 이 false → 아무 일 없음.

### `smoke.py` 가 JWT 를 어떻게 서명하나 `[확인]`

`heymoa-lab/smoke.py:56-70`, 표준 라이브러리만 쓴다.

| 항목 | 값 | 출처 |
|---|---|---|
| 알고리즘 | **HS256** (`hmac.new(..., hashlib.sha256)`) | `smoke.py:68` |
| 헤더 | `{"alg":"HS256"}` — **`typ` 없음** | `smoke.py:61` |
| 클레임 | `sub` · `token_type: "access"` · `iat` · `exp = iat + 900` | `smoke.py:63-66` |
| 시크릿 | `SMOKE_TOKEN_SECRET`, 기본값 `access-token-jwt-secret-12345678901234567890-!@#$%^&*()` | `smoke.py:26-28` |
| 사용자 | `SMOKE_USER_ID`, 기본 `0SMOKEUSER001` | `smoke.py:29` |
| 실어 보내는 법 | `Cookie: {COOKIE}={TOK}` 헤더, `COOKIE` 기본 `access_token` | `smoke.py:25`, `:84` |

시크릿 원본은 **`heymoa-server/src/main/resources/application.yml:311`** —
`local` 프로필의 `auth.access-token.secret` 이다. 값이 정확히 일치한다 `[확인]`.
운영에는 없는 길이다(Secrets Manager). 주석이 「뒷문이 아니라 local 프로필의 성질」이라고 적는다.

서버 쪽 검증 `[확인]`:

- `JwtConfig.kt:19-20` — `NimbusJwtDecoder.withSecretKey(SecretKeySpec(secret.toByteArray(),"HmacSHA256")).macAlgorithm(HS256)`
- `CookieBearerTokenResolver.kt:16` — 쿠키 중 `authProperties.accessToken.cookie.name` 과
  이름이 같은 것에서 토큰을 꺼낸다 (**이름이 설정 가능**)
- `token_type` 은 발급 때만 넣고 **디코드 때 검사하지 않는다** (`JwtTokenProvider.kt:37-38` 외에 검증 코드 없음) `[확인]`

랩에서는 `./lab smoke N` 이 쿠키 이름을 `access_token_env-00N` 으로 바꿔 넘긴다
(`heymoa-lab/lab:768`) — server 의 `AUTH_ACCESS_TOKEN_COOKIE_NAME` 기본값과 맞춘 것
(`compose.yml:269`). 사용자도 psql 로 직접 심는다 (`lab:761-764`).

### Playwright 에서 쿠키를 주입해 로그인 상태를 만들려면 — 정확히 필요한 것

필요한 것 목록:

1. **HS256 서명 JWT 한 장.** `smoke.py:56-70` 과 같은 클레임.
   TS 로 옮길 때 의존 0으로 가능 — `node:crypto` 의 `createHmac("sha256", secret)` + base64url.
2. **시크릿**: `application.yml:311` 의 local 값. 하드코딩 말고 env 로 받는 게 맞다 (랩이
   슬롯마다 갈아 끼울 수 있으므로).
3. **쿠키 이름**: web 쪽 코드는 `access_token` 만 안다. 랩의 슬롯 격리 이름을 쓰면
   `proxy.ts` 선행 갱신은 안 돌지만 **server 호출 자체는 된다** (server 는 자기 설정 이름을 본다).
   👉 e2e 용으로는 `AUTH_ACCESS_TOKEN_COOKIE_NAME=access_token` 을 명시해 **이름을 맞추는 쪽**이 맞다.
4. **DB 에 사용자 한 행.** `lab:761-764` 와 같은 insert. JWT 의 `sub` 가 `users.id` 여야 한다.
5. **`browserContext.addCookies([...])`** — 또는 `globalSetup` 으로 `storageState` 를 한 번 굽기.
   - `domain: "localhost"`, `path: "/"`, `httpOnly: true`
   - `secure`: server local 프로필이 `secure: true` 로 심는데(`application.yml:65`),
     Playwright 주입은 우리가 값을 정한다. `http://localhost` 는 Chromium 이 신뢰 출처로
     쳐서 Secure 쿠키가 통한다 `[추정 — 실행 안 해 봄]`. 안 통하면 `secure:false` 로 넣으면 된다.
   - `sameSite: "Lax"` — 3100↔8080 은 같은 등록가능도메인(`localhost`)이라 same-site 다 `[추정]`.
6. **refresh 쿠키는 만들 수 없다** `[확인]`. refresh 는 JWT 가 아니라
   `RefreshTokenGenerator.kt` 가 hash-secret 으로 만들고 **DB 에 해시가 저장된다**.
   → e2e 는 **access token 만** 주입하고, 그 30분(`application.yml:59` `ttl: 30m`) 안에 끝내야 한다.
   `proxy.ts` 는 refresh 쿠키가 없으면 조용히 통과하므로 방해하지 않는다 `[확인]`.
7. **Google OAuth 는 못 탄다.** `lib/auth/paths.ts:57-64` 의 `buildGoogleOAuthUrl` 은
   최상위 이동이고 진짜 구글 동의 화면이다. 쿠키 주입이 **유일한 길**이다.

---

## 5. seed test — 회의 하나 + 실시간 전사까지

`smoke.py` 가 이미 그 순서를 안다. **그대로 옮겨 적는다** (`heymoa-lab/smoke.py:97-190`).

### REST 순서 `[확인]`

| # | 메서드 | 경로 | 본문 | 기대 | 꺼내는 값 | smoke.py 줄 |
|---:|---|---|---|---|---|---|
| 0 | GET | `/v1/users/me` | — | 200 | (토큰 확인) | 99 |
| 1 | POST | `/v1/workspaces` | `{"name": "..."}` | 201 | `workspaceId` | 105 |
| 2 | POST | `/v1/workspaces/{wid}/projects` | `{"name": "..."}` | 201 | `projectId` | 110 |
| 3 | POST | `/v1/projects/{pid}/notes` | `{"title": "..."}` | 201 | `noteId` | 115 |
| 4 | POST | `/v1/notes/{nid}/transcription-sessions` | `{}` | 201 | `sessionId` | 120 |
| 5 | (실시간 구간 — 아래) | | | | | 124-190 |
| 6 | POST | `/v1/notes/{nid}/meeting-end` | `{}` | 204/200 | — | 227 |
| 7 | GET | `/v1/notes/{nid}` | — | 200 | — | 228 |

모든 호출에 `Cookie: access_token=<JWT>` + `Content-Type: application/json` (`smoke.py:82-86`).
응답은 `{success, data, error}` 봉투이고 `data` 만 꺼낸다 (`smoke.py:96`).

⚠️ **4번 「전사 세션 201」은 DB 레코드일 뿐이다.** 주석이 직접 그렇게 말한다
(`smoke.py:124-127`): 실제 경로는 STOMP 로 오디오를 흘릴 때 열린다.

### STOMP 실시간 구간 `[확인]` (`smoke.py:129-190`)

```
WS      ws://{host}/ws/transcriptions            (SMOKE_WS)
쿠키     access_token=<JWT>  · Origin: {SMOKE_WEB_ORIGIN}
CONNECT → CONNECTED 헤더의 user-name == USER_ID 여야 인증 성공
SUBSCRIBE /user/queue/transcription-sessions/{replyId}/events
SEND      /app/transcription-sessions/{sid}/connect      헤더 reply-id: {replyId}
          → MESSAGE 를 몇 통 훑어 type == "CONNECTED" 를 찾는다
          (첫 통이 CONNECTED 라고 가정하면 안 된다 — 업체가 죽으면 CAPTURE_STATE 가 먼저 온다)
SEND ×12  /app/transcription-sessions/{sid}/audio
          헤더 chunkSeq: 0..11 · captureSamples: seq*1600
          본문 16kHz mono PCM16 1600샘플(=0.1초) 무음 = 3200 바이트
SEND      /app/transcription-sessions/{sid}/stop   본문 {"finalChunkSeq": 11}
          → ACK · PARTIAL · FINAL 중 하나라도 오면 왕복 성공. COMPLETED/ERROR 에서 멈춤
```

🔴 **좌표 둘(`chunkSeq`·`captureSamples`)이 다 있어야 서버가 받는다** (`smoke.py:180`).
web 쪽도 같은 헤더를 쓴다 (`lib/transcription/socket.ts:159-166`).

WS 구현은 `heymoa-lab/wsstomp.py` — 표준 라이브러리만 쓴 STOMP-over-WS 클라이언트.
`StompWs(url, cookie=..., origin=..., timeout=8)` · `connect()` · `subscribe()` ·
`send_stomp()` · `send_binary_stomp()` · `recv_stomp()` · `json_body()`.

### Playwright 용 seed 에 필요한 것 — 목록

| # | 필요한 것 | 지금 있나 |
|---:|---|---|
| 1 | HS256 토큰 서명기 (TS) | ❌ — `smoke.py:56-70` 을 옮겨야 함 |
| 2 | 사용자 DB insert | ❌ web 쪽엔 없음. `lab:761-764` 를 부르거나 랩 API 필요 |
| 3 | 1~4번 REST 순서를 돌리는 헬퍼 | ❌ — `request` fixture 로 20줄이면 됨 |
| 4 | 쿠키 주입 (`addCookies` 또는 `storageState`) | ❌ |
| 5 | 목 ULID → seed 가 돌려준 실제 ID 로 교체 | ❌ — 지금 spec 들은 전부 하드코딩 |
| 6 | 전사가 **붙은** 상태 | ⚠️ 브라우저로 만들려면 §6. 서버 측면만이면 STOMP 를 테스트에서 직접 밀면 됨 |
| 7 | 테스트 사이 정리 | ❌ — 워크스페이스를 매번 새로 만들면 필요 없음 (`smoke.py` 방식) |

실시간 전사를 **브라우저 밖**에서 밀어 넣고 화면은 구독만 보게 하는 길이 제일 싸다
`[추정]` — 화면의 `NoteTopicClient`(`lib/notes/note-topic-client.ts`)가 같은
`/ws/transcriptions` 를 구독하므로, `smoke.py` 방식으로 오디오를 밀면 화면에 뜬다.
그러면 §6 의 마이크 문제를 통째로 피한다.

---

## 6. 마이크 `[확인]`

### 어디서 부르나

| 단계 | 파일:줄 |
|---|---|
| `getUserMedia` 호출 **단 한 곳** | `lib/transcription/audio.ts:139` — `PcmAudioCapture.requestPermission()` |
| 제약 | `lib/transcription/audio.ts:140-147` — `channelCount: 1`, `echoCancellation/noiseSuppression/autoGainControl` 전부 `true` |
| 그 위 래퍼 | `lib/transcription/realtime-session.ts:107-108` |
| 화면에서 부르는 곳 | `components/transcription/recording-provider.tsx:570` — `await controller.requestPermission()` |
| phase | `recording-provider.tsx:539` `requesting-permission` → `:575` `connecting` → `:595` `recording` |
| 거부 처리 | `recording-provider.tsx:186-187` — `NotAllowedError`/`PermissionDeniedError` → 「마이크 권한이 필요합니다…」 토스트 |

### MediaRecorder 를 쓰지 않는다 🔴

`MediaRecorder` 는 **코드베이스 어디에도 없다** `[확인 — grep 0건]`.
대신 **AudioWorklet 으로 생 PCM 을 뜬다**:

| 항목 | 값 | 출처 |
|---|---|---|
| 포맷 | 16 kHz · mono · **PCM16 LE** (생 바이트, 컨테이너 없음) | `lib/transcription/capture-config.ts:10-12` |
| AudioContext | `new AudioContext({ sampleRate: 16_000 })`, 실제 열린 값을 다시 읽음 | `audio.ts:157-159` |
| 워크릿 | `/pcm-capture-worklet.js` → `pcm-capture-processor` | `audio.ts:169-173`, `public/pcm-capture-worklet.js` |
| 워크릿 프레임 | **20 ms** | `capture-config.ts:22` |
| 전송 청크(배치) 주기 | **100 ms** (= 1600샘플 = 3200 바이트) | `capture-config.ts:24` |
| 프레임 최대 | 32,000 B (1초분) | `capture-config.ts:16` |
| 재전송 버퍼 | 10 MiB ≈ 5분 | `capture-config.ts:26` |
| 백프레셔 | `bufferedAmount > 96,000` | `capture-config.ts:30`, `socket.ts:155` |
| 레벨 미터 | `AnalyserNode` fftSize 1024, 50 ms 마다 | `audio.ts:180-181`, `:218-232` |
| 무음 싱크 | `GainNode(0)` → destination (워크릿을 살려두려고) | `audio.ts:183,187-188` |

`captureSamples` 는 워크릿의 `currentFrame` 에서 온다 — **`process` 를 못 불린 만큼 값이 뛰고
그 점프가 곧 캡처 공백**이다 (`public/pcm-capture-worklet.js:16-18`).

### 가짜 오디오를 물리려면

| 하고 싶은 것 | 필요한 것 | 지금 |
|---|---|---|
| 권한 팝업 없이 | `--use-fake-ui-for-media-stream` | ✅ 이미 있음 |
| 장치가 있는 척 | `--use-fake-device-for-media-stream` | ✅ 이미 있음 |
| **내가 정한 소리** | `--use-file-for-fake-audio-capture=/abs/path.wav` (`%noloop` 를 안 붙이면 반복) | ❌ 없음 — 추가해야 함 |
| 그 wav | 16 kHz mono PCM 로 준비 | ❌ 저장소에 없음 `[확인]` |

지금 상태로도 **녹음 시작 자체는 된다** — Chrome 의 기본 가짜 장치가 비프 톤을 준다 `[추정]`.
그래서 `e2e/smoke.spec.ts:1253` 「starts and ends a meeting through one confirmation」 같은
테스트가 목 환경에서 산다. 다만 **실서버 + 진짜 Soniox 로 가면 전사 내용을 기대할 수 없다.**
랩의 `fake-soniox` 는 **소리를 안 듣고 청크를 센다**(`qa-조사/01-음성과-실시간.md` §0) —
👉 **랩에 붙일 때는 `--use-file-for-fake-audio-capture` 가 필요 없다.** 무음이든 비프든
청크 수만 맞으면 같은 전사가 나온다. wav 가 필요해지는 것은 진짜 Soniox 를 부를 때뿐이다.

한 가지 더: `AudioContext` 는 사용자 제스처 없이는 `suspended` 로 뜬다.
코드가 `:161-163` 에서 `resume()` 을 부르고, e2e 는 항상 버튼 클릭으로 시작하므로 문제없다 `[추정]`.

---

## 7. 막히는 것 전부 — 실서버 + 실브라우저 E2E

분류: **[설정만]** 값 바꾸면 됨 · **[코드]** web 또는 e2e 를 고쳐야 함 · **[못 함]** 지금 구조로는 불가.

| # | 막히는 것 | 근거 | 분류 | 무엇을 하면 되나 |
|---:|---|---|---|---|
| 1 | `playwright.config.ts:30` 이 `NEXT_PUBLIC_API_MOCKING: "enabled"` 를 하드코딩 | 파일 | **코드** | `process.env.E2E_MOCKING ?? "enabled"` 로 열거나 project 를 둘로 가른다 |
| 2 | **CORS**: baseURL 이 3100 인데 server local 의 `auth.cors.allowed-origins = ${app.web.base-url} = http://localhost:3000` | `application.yml:85`, `:293-294`, `SecurityConfig.kt:160` | **설정만** | server 에 `APP_WEB_BASE_URL=http://localhost:3100`, 또는 Playwright 포트를 3000 으로. **랩은 `LAB_ORIGIN` 으로 같은 출처를 만들어 이 문제가 아예 없다** (`compose.yml:501-509`) |
| 3 | **WS 핸드셰이크 Origin** 도 같은 목록을 본다 | `TranscriptionStompConfig.kt:41` | **설정만** | 2번과 동시에 풀린다 |
| 4 | 목 DB ULID 하드코딩 — `01K0000000000` 등 9종 | `e2e/*.spec.ts` | **코드** | seed 가 돌려준 ID 를 쓰도록 spec 을 고친다. **69건 중 대부분이 여기 걸린다** |
| 5 | 로그인 수단이 Google OAuth 뿐 | `lib/auth/paths.ts:57-64` | **못 함**(자동화 불가) → 우회는 쿠키 주입 | `addCookies` + HS256 토큰 (§4) |
| 6 | **쿠키 이름이 `const`** — env 로 못 바꿈 | `lib/auth/cookies.ts:1-2`, `compose.yml:510-520` | **코드**(web) 또는 **설정만**(server 쪽 이름을 `access_token` 으로 고정) | 랩 슬롯 격리를 포기하거나 web 을 env 로 바꾸거나 |
| 7 | **refresh 쿠키를 못 만든다** (DB 에 해시가 있음) | `RefreshTokenGenerator.kt` | **못 함** | access 만 주입하고 30분 안에 끝낸다. proxy 는 refresh 없으면 통과(`proxy.ts:56-64`) |
| 8 | 사용자 DB 행이 없으면 `/v1/users/me` 가 실패 | `lab:761-764` | **코드**(seed 스크립트 필요) | psql insert 또는 랩 `./lab smoke` 재사용 |
| 9 | 목 스트림 배속 노브 `mockChatSpeed` 가 실서버엔 없음 | `smoke.spec.ts:19-23` | **코드** | 챗 SSE 테스트의 타임아웃을 늘리거나 실서버 판에서 제외 |
| 10 | 전역 timeout 없음 + retries 0. 실서버는 LLM·전사 왕복이 훨씬 느림 | `playwright.config.ts:13` | **설정만** | project 별 `timeout`/`retries` 를 둔다 |
| 11 | `synthetic-ledger-rail.spec.ts` 가 로컬 JSON 픽스처를 정답으로 씀 | `:3, :28` | **코드** | 실서버 판에서는 개수를 유도할 원본이 없다 — 이 spec 은 목 전용으로 둔다 |
| 12 | `chat-turn-stream.spec.ts` 가 「MSW 상태가 페이지 힙에 산다」를 전제로 새로고침을 회피 | `:10-13` | **코드**(오히려 실서버에서 더 쉬워짐) | 실서버 판에서는 진짜 새로고침으로 바꿀 수 있다 |
| 13 | `/mock-oauth`·`/mock-review` 경로를 지나는 테스트 | `app/mock-oauth/page.tsx`, `smoke.spec.ts:1501` | **못 함**(실서버 판에서) | Linear·GitHub 진짜 OAuth 는 자동화 불가. 목 전용으로 남긴다 |
| 14 | 가짜 **파일** 오디오 플래그 없음 | `playwright.config.ts:18-23` | **설정만** | `--use-file-for-fake-audio-capture=...` 추가. **랩(fake-soniox)에는 불필요** — §6 |
| 15 | `webServer` 가 `next dev` — 프로덕션 번들이 아니고, `NEXT_PUBLIC_*` 재빌드 함정도 여기선 안 드러남 | `:27` | **설정만** | 실서버 판은 `next build && next start` 로 도는 게 맞다 `[추정]` |
| 16 | 실서버 데이터가 테스트 사이에 남는다 (목은 새 문서마다 초기화) | — | **코드** | `smoke.py` 처럼 매 테스트가 워크스페이스를 새로 만든다 |
| 17 | CI 가 없다 — 실서버 E2E 를 어디서 돌릴지 정해진 곳이 없음 | `.github` 부재 | **못 함**(지금은) | `./lab up N --web` 위에서 돌리는 게 가장 가깝다 |
| 18 | `AUTH_COOKIE_DOMAIN` 기본이 `.heymoa.app` — 로컬에서 만료 쿠키 삭제가 안 먹음 | `lib/auth/cookies.ts:37-38` | **설정만** | `AUTH_COOKIE_DOMAIN=` (빈 값 = host-only). `??` 라 빈 문자열이 살아남는다 |

### 가장 싼 길 `[추정]`

1. **`./lab up N --web` 위에서 돈다.** `LAB_ORIGIN` 이 같은 출처를 만들어
   #2·#3·#18 이 한꺼번에 사라진다 (`compose.yml:501-507` 이 그렇게 적는다).
2. `playwright.config.ts` 에 project 를 하나 더 둔다 — `chromium-live`,
   `baseURL` 은 랩 주소, `webServer` 없음, `NEXT_PUBLIC_API_MOCKING` 은 랩이 이미 `disabled`.
3. `testMatch` 로 실서버 판 spec 을 가른다. **기존 69건은 건드리지 않는다** —
   목 판은 목 판대로 값이 있다(UI 회귀).
4. 쿠키 주입 + REST seed 헬퍼 하나 (§4·§5). 20~40줄.
5. 전사는 브라우저 마이크 대신 **테스트가 STOMP 로 직접 민다** (`wsstomp.py` 를 TS 로, 또는
   `smoke.py` 를 그냥 부른다). §6 의 마이크 문제 전체를 건너뛴다.

---

## 확인 못 한 것

- Playwright `addCookies` 로 `secure:true` 쿠키가 `http://localhost:3100` 에 실제로 앉는지 — **안 돌려 봤다**
- `next dev` 에 `--port 3100` 을 주고 `webServer.env` 가 `.env.local` 을 실제로 이기는지 — Next 문서상 그렇다는 것만 `[추정]`
- 실서버 응답이 목과 **모양까지** 같은지 — `openapi3.yml`/orval 생성 코드를 대조하지 않았다
- 69건 중 정확히 몇 건이 실서버로 살아남는지 — spec 을 한 줄씩 대조하지 않았다. 「대부분 #4 에 걸린다」는 `[추정]`
