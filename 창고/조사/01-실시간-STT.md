# 실시간 STT 외부 의존을 로컬·CI 에서 어떻게 대체하나

조사일 2026-09-14. 대상은 heymoa-server 가 붙는 Soniox 실시간 전사
(`wss://stt-rt.soniox.com/transcribe-websocket`, `stt-rt-v5`).

## 1. Soniox 가 공식으로 주는 개발·테스트 수단

### 없는 것

- **sandbox 환경 · 별도 test endpoint** — 문서 어디에도 없다. 실시간 STT 의 진입점은
  `wss://stt-rt.soniox.com/transcribe-websocket` 하나다.
  ([WebSocket API](https://soniox.com/docs/api-reference/stt/websocket-api))
- **테스트 전용 키 / 과금 안 되는 키** — 없다. 뒤에 나오는 임시 키는 수명만 짧을 뿐
  실제 과금 키다.
- **무료 티어 · 무료 크레딧** — **2025-10-27 자로 폐지됐다.** 그전에는 신규 계정에
  $200(문서 표현으로 STT 약 2,000시간)을 줬다. 공지 문장은 "We will no longer offer
  free credits going forward" 이고, 기존 계정의 잔여 크레딧은 유지된다고 돼 있다.
  ([Free credits update](https://soniox.com/blog/2025-10-27-free-credits-update-for-soniox-api))
  → **신규 가입자는 첫 1초부터 유료다.** 팀에 새 사람이 들어오면 각자 키를 만들어도
  공짜 구간이 없다.
- **온프레미스 / 자체 호스팅** — 제품 페이지에는 *지역별 클라우드* 만 있다
  (US, EU, Japan, India 제공, Korea 등 예정). "on-premises" 문구는 그 페이지에서
  확인하지 못했다. ([Speech-to-Text](https://soniox.com/speech-to-text))
  검색 요약에는 온프레 언급이 있었으나 1차 출처를 못 찾았으므로 **확인 못 함**으로 둔다.

### 있는 것

- **임시 API 키** (`POST` create_temporary_api_key). 브라우저에 장기 키를 내려보내지
  않으려고 있는 기능이다. `usage_type: "transcribe_websocket"`,
  `expires_in_seconds` 1~3600, `single_use`, `max_session_duration_seconds` 1~18000.
  ([Create temporary API key](https://soniox.com/docs/api-reference/auth/create_temporary_api_key))
  개발용 대체제는 아니지만, **키 유출 반경을 줄이는 수단**으로는 쓸 수 있다.
- **한도** (기본값, 콘솔에서 상향 요청 가능)
  | 항목 | 값 |
  |---|---|
  | 분당 요청 | 100 |
  | 동시 연결 | 10 |
  | 스트림 최대 길이 | 300분 (**상향 불가**) |

  ([Limits & quotas](https://soniox.com/docs/stt/rt/limits-and-quotas))
  동시성은 조직 → 프로젝트 순으로 검사하고, 걸리면 `429` 를 준다. 콘솔의
  Usage > Activity 에서 실시간 동시 요청 수를 본다.
  ([Concurrency limits](https://soniox.com/docs/guides/concurrency-limits))
  **동시 연결 10 이 CI 에 직접 걸린다** — 통합 테스트를 실제 업체로 병렬 실행하면
  10개를 넘기는 순간 테스트가 아니라 한도가 실패를 만든다.
- **과금 기준이 「스트림 전체 길이」** 다. 처리한 오디오 길이가 아니다. 침묵이어도
  붙잡고 있으면 돈이 나간다. ([Connection keepalive](https://soniox.com/docs/stt/rt/connection-keepalive))
  → 로컬 개발에서 붙여 놓고 점심 먹으러 가면 그만큼 청구된다. 실시간은 $0.12/hr.
  ([Pricing](https://soniox.com/pricing))
- **에러 타입 표** 가 있고 릴리스 간 안정적이라고 명시돼 있다. 재시도 가이드도 같이 있다.
  ([Errors](https://soniox.com/docs/api-reference/errors))

**정리: Soniox 쪽에서 얻을 수 있는 공짜 개발 수단은 없다. 대체제는 우리가 만든다.**

## 2. 다른 곳은 로컬·CI 에서 어떻게 대체하나

실시간 STT 벤더 전반에 공통인 패턴은 네 가지다.

### (a) 벤더 URL 을 설정값으로 두고 가짜 서버를 꽂는다 — 가장 흔하다

WebSocket 클라이언트는 결국 URL 하나를 받는다. 그 URL 을 상수가 아니라 설정으로
두면 로컬에서는 `ws://localhost:…` 로 바꿔 끼울 수 있다. Deepgram 은 자체 호스팅
배포를 안내하면서 **"기본 `api.deepgram.com` 대신 자기 endpoint 를 지정하라"** 고
같은 방식을 공식 문서에 적어 뒀다.
([Using SDKs with Self-Hosted](https://developers.deepgram.com/docs/using-sdks-with-self-hosted))

heymoa 는 **이미 이 구조다** (`transcription.soniox.endpoint`,
`heymoa-server/src/main/resources/application.yml:131`). 그래서 (a) 는 새로 만들 것이
거의 없다. 3·5절에서 다시 다룬다.

### (b) 벤더의 자체 호스팅 이미지를 로컬에 띄운다

- **Deepgram**: Docker/Podman·Kubernetes·SageMaker·베어메탈로 자체 호스팅을 공식 지원.
  Docker Compose 템플릿까지 준다.
  ([Self-hosted introduction](https://developers.deepgram.com/docs/self-hosted-introduction),
  [docker/README](https://github.com/deepgram/self-hosted-resources/blob/main/docker/README.md))
- **Soniox**: 앞서 적었듯 확인 못 함.

이 경로는 **벤더가 주는 경우에만** 가능하고, 라이선스·GPU 가 따라온다. Soniox 에는
지금 해당 없음.

### (c) 로컬 오픈소스 STT 로 갈아끼운다

faster-whisper 계열로 WebSocket 스트리밍을 얹은 자체 호스팅 서버들이 있다.

- **WhisperLive** (docker 이미지 제공, WebSocket 스트리밍 + OpenAI 호환 REST)
  ([hwdsl2/docker-whisper-live](https://github.com/hwdsl2/docker-whisper-live))
- **WhisperLiveKit** (스트리밍 ASR + 화자 분리, OpenAI/Deepgram 호환 API 표방)
  ([QuentinFuxa/WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit))
- **VoiceStreamAI** (WebSocket + VAD + faster-whisper)
  ([alesaccoia/VoiceStreamAI](https://github.com/alesaccoia/VoiceStreamAI))

**함정**: 이들은 *자기* 프로토콜을 쓴다. Soniox 의 설정 JSON 한 통 → 바이너리 프레임 →
`{"tokens":[…]}` → 빈 프레임 → `finished` 라는 계약을 그대로 말해 주지 않는다.
그러니 붙이려면 **프로토콜 변환기를 하나 더 만들어야 한다.** 실제 음성 인식 품질이
필요할 때만 값을 하는 선택지고, "로컬에서 앱이 돌게 한다"는 목적에는 과하다.

### (d) 벤더를 아예 안 부르고 대본을 읽는 목을 쓴다

Soniox 를 쓰는 실제 프로젝트에서 관측된 사례:
`soniox-shim` 은 "Tests run against a fake Soniox REST server in `tests/fake_soniox.py`;
no API key needed" 라고 적어 뒀다.
([deltix-consulting/soniox-shim](https://github.com/deltix-consulting/soniox-shim))
같은 저장소 계열에서 **Chrome 의 fake capture device 로 톤을 흘려 보내
「토큰 → WebSocket → connected」 경로만 검증하고, 전사 결과는 기대하지 않는다**는
서술도 있다 — 연결을 증명하는 것이지 인식을 증명하는 것이 아니라고 스스로 못박았다.

이게 heymoa 의 `MockSonioxRealtimeServer` 와 같은 계열이다.

### 브라우저 쪽은 도구가 따로 있다

heymoa 는 WebSocket 이 두 단이다 (브라우저 ↔ heymoa-server, heymoa-server ↔ Soniox).
**브라우저 단**에는 기성 도구가 있다:

- **Playwright `page.routeWebSocket()`** — 1.48.0 에서 추가. 기본값이 *서버에 연결하지
  않음* 이라 통신 전체를 목으로 대체할 수 있고, `connectToServer()` 로 중계도 된다.
  ([v1.48.0 release](https://github.com/microsoft/playwright/releases/tag/v1.48.0),
  [WebSocketRoute](https://playwright.dev/docs/api/class-websocketroute))
  주의: `onMessage` 로 개입하는 순간 **양쪽 중계가 끊기고 전부 직접 처리해야 한다.**
- **MSW** — 2.0 계열에서 `ws.link()` 로 WebSocket 가로채기 지원.
  ([Mocking WebSocket](https://mswjs.io/docs/websocket/), [ws API](https://mswjs.io/docs/api/ws/))

**서버 ↔ 벤더 단**(= heymoa 의 실제 문제)에는 이런 게 거의 없다. WireMock 은
WebSocket 을 **4.x 베타에서야** 지원한다. ([WireMock WebSockets](https://wiremock.org/docs/websockets/),
[issue #3031](https://github.com/wiremock/wiremock/issues/3031))
그래서 JVM 쪽 실무 해법은 대개 "작은 WebSocket 서버를 직접 띄운다"로 귀결된다.

## 3. 녹음-재생(record/replay)을 WebSocket 에 적용하기

### HTTP 의 VCR/cassette 에 대응하는 물건은 사실상 없다

- **VCR / vcrpy** 는 HTTP 라이브러리를 가로채는 구조다 (urllib3, requests, httplib2 …).
  WebSocket 지원은 문서에 없다. ([vcrpy usage](https://vcrpy.readthedocs.io/en/latest/usage.html))
- **mitmproxy** 는 WebSocket 을 **기록·가로채기는 한다.** 그런데 문서가 명시적으로
  이렇게 적어 뒀다: *"Client or server replay is not possible yet."*
  ([Protocols](https://docs.mitmproxy.org/stable/concepts/protocols/))
  즉 녹음은 되는데 **재생이 안 된다.** PING/PONG 은 중계만 하고 저장하지도 않는다.

왜 어려운지는 성질이 다르기 때문이다. HTTP 는 요청 1 : 응답 1 이라 키로 찾아 꺼내면
되지만, WebSocket 은 **양방향 · 비대칭 · 시간이 의미를 갖는다.** 클라이언트가 보낸
오디오 프레임 수와 서버가 보낸 토큰 메시지 수가 1:1 이 아니고 (Soniox 는 자기 박자로
토큰을 밀어낸다), 어떤 메시지를 언제 보내느냐가 곧 테스트 대상이다.

### 그래서 사람들이 실제로 하는 것

1. **녹취는 하되 재생은 직접 한다.** 실제 세션에서 서버가 보낸 JSON 메시지들을
   `[{ms: 120, payload: "{\"tokens\":[…]}"}, …]` 같은 단순 대본으로 떨궈 두고,
   가짜 서버가 그 대본을 타이밍대로 흘린다. 카세트를 "라이브러리가 관리하는 것"이
   아니라 **평범한 fixture 파일**로 다루는 것이다.
2. **대본을 반응형이 아니라 능동형으로 짠다.** heymoa 의 목 주석이 이미 그 교훈을
   적어 뒀다 — "업체가 스스로 내보내는 구조라 「commit 을 받으면 답한다」 같은
   반응형 대본이 없다"
   (`heymoa-server/src/test/kotlin/com/heymoa/support/soniox/MockSonioxRealtimeServer.kt`).
   요청-응답으로 목을 짜면 **실제 벤더가 하지 않는 약속을 목이 대신 지켜 준다.**
   같은 파일에 그 사고 기록이 남아 있다: 예전 목은 `{"type":"finalize"}` 에
   `finished` 로 답했는데 실제 Soniox 는 그러지 않는다 — 종료가 되는 줄 알았던 것이다.
3. **바이트 단위 재현이 필요하면 프록시 대신 탭(tap)을 붙인다.** 클라이언트 코드에
   "주고받은 프레임을 파일로 덤프" 하는 스위치를 두는 쪽이, WebSocket 을 이해하는
   프록시를 세우는 것보다 싸다.

## 4. 가짜 STT 서버가 어디까지 흉내내야 실제 버그를 잡나

heymoa 의 설정값 하나하나가 **벤더의 어떤 성질을 전제한 것**이다. 목이 그 성질을
안 가지면 그 설정을 검증하는 테스트는 전부 거울이 된다.

| 흉내낼 성질 | 안 흉내내면 무엇을 못 잡나 | heymoa 의 관련 값·코드 |
|---|---|---|
| **비확정(partial) 토큰이 먼저, 확정(final)이 나중에, 같은 구간이 다시 온다** | 누적기가 비확정 텍스트를 확정으로 이어 붙여 중복 출력. 재연결 뒤 `confirmedText` 가 앞을 이어받는 버그 | `UtteranceAccumulator`, `is_final` |
| **한 메시지에 이벤트가 둘일 수 있다** (`{"tokens":[…], "finished":true}`) | `tokens` 를 보고 return 하면 `finished` 에 영영 도달 못 함 → `stop` 이 매번 타임아웃. **실제로 겪은 버그** | `SonioxRealtimeMessageCodec.decode` 주석 |
| **종료 신호는 빈 프레임이다.** `finalize` 는 스트림을 끝내지 않는다 | 목이 `finalize` 에 `finished` 로 답해 주면 종료 경로가 통과하고 운영에서만 매달린다 | `final-drain-timeout: 10s` |
| **연결 직후 서버가 아무 말도 안 한다** (오디오가 흐르기 전엔 응답 없음) | "연결 성공 = 첫 메시지 수신" 으로 짠 코드가 로컬에서만 동작. heymoa 는 **설정 전송을 준비 완료로 본다** | `SonioxRealtimeTranscriptionClient.connect` 주석 |
| **잘못된 키가 connect 실패가 아니라 런타임 에러로 온다** | 위 결정의 대가. 목이 handshake 에서 401 로 거절하면 이 경로가 안 밟힌다 | `connect-timeout: 5s`, `Error` 이벤트 |
| **20초 무음이면 서버가 닫는다** ([출처](https://soniox.com/docs/stt/rt/connection-keepalive)) | keepalive 스케줄러가 안 돌아도 테스트가 녹색. 브라우저 망이 끊긴 상황이 운영에서만 터짐 | `keepalive.idle-after: 8s` (최악 간격은 2배 = 16s, 20s 안) |
| **스트림 전체 길이로 과금** | `max-idle` 의 존재 이유. 목은 돈을 안 받으니 이건 **테스트가 아니라 계측으로 잡아야 한다** | `keepalive.max-idle: 60s`, `watchdog.stale-after: 60s` |
| **연결이 중간에 끊긴다** (`Closed`, transport 에러) | 재연결 3회 상한·오디오 원점 재계산·`DEGRADED` 1회 전송이 전부 미검증 | `MAX_RECONNECT_ATTEMPTS = 3`, `reconnectOrFailLocked` |
| **에러 타입별 재시도 가능 여부** | 재시도 불가 에러를 무한 재시도하거나 그 반대 | `RETRYABLE_TYPES = {request_timeout, max_duration_reached, service_unavailable}` |
| **지연** (토큰이 즉시 오지 않음) | 즉답하는 목은 경합을 감춘다. 「목이 성질까지 흉내내야 한다」의 그 병 | `endpoint-detection.max-delay: 1500ms` |
| **v5 전용 파라미터를 옛 모델이 거절** / 범위 밖 값 거절 | 목이 설정 JSON 을 검사하지 않으면 잘못된 조합이 배포까지 감 | `EndpointDetectionProperties.init` 의 `require` |
| **스트림 300분 상한** ([출처](https://soniox.com/docs/stt/rt/limits-and-quotas)) | 장시간 회의에서 `max_duration_reached` 로 끊길 때의 이어받기 | `max_duration_reached` 가 retryable 에 들어 있음 |
| **동시 연결 10 초과 시 429** ([출처](https://soniox.com/docs/guides/concurrency-limits)) | 여러 회의 동시 진행 시의 거절 처리 | **현재 `limit_exceeded` 가 `RETRYABLE_TYPES` 에 없다** |

### 여기서 나온 실제 발견 둘

1. **`limit_exceeded`(429) 가 재시도 목록에 없다.** Soniox 문서는 일시적
   `limit_exceeded` 를 **지수 백오프로 재시도하라**고 분류한다
   ([Errors](https://soniox.com/docs/api-reference/errors)). heymoa 의
   `RETRYABLE_TYPES` 는 `request_timeout`·`max_duration_reached`·`service_unavailable`
   셋뿐이라, 동시 연결 10 을 넘긴 순간 그 회의는 **되살릴 수 있는데도 죽는다.**
   (코드 주석은 "모르는 값은 치명으로 둔다"고 의도를 밝혀 뒀으니, 목록을 넓히는 판단만
   남았다.)
2. **현재 목은 지연·keepalive·중간 끊김을 대본으로 못 만든다.**
   `MockSonioxRealtimeServer` 는 오디오 첫 프레임에 partial, 빈 프레임에 final+finished
   를 낸다. `emitError`·`closeSocket` 은 있지만 **시간을 흘리는 수단이 없고**,
   `{"type":"keepalive"}` 를 받았는지 세지 않으며, 20초 무음에 스스로 닫지도 않는다.
   → keepalive 스케줄러와 재연결의 시간축이 목 바깥에 있다.

## heymoa 에 적용한다면

1. **로컬 `dev` 프로파일에서 기존 `MockSonioxRealtimeServer` 를 그대로 띄운다.**
   엔드포인트는 이미 설정값(`application.yml:131`)이고 목은 이미 있다 — 테스트
   스코프에서 `dev` 소스셋으로 옮기고 `application-local.yml` 에 `ws://localhost:…` 를
   넣는 것이 전부다.
   *노력: 파일 위치 이동 + 설정 두 줄. 얻는 것: `SONIOX_API_KEY` 없이 로컬 전 구간이
   돈다.*
2. **목에 「20초 규칙」과 「지연」을 넣는다.** 마지막 오디오/`keepalive` 수신 시각을
   들고 있다가 20초가 지나면 스스로 소켓을 닫고, 토큰 방출에 지연을 걸 수 있게 한다.
   *노력: 목 파일 안 30~50줄. 얻는 것: keepalive 스케줄러·재연결·워치독이 처음으로
   실제로 검사된다 (지금은 셋 다 목이 그 상황을 못 만든다).*
3. **`limit_exceeded` 를 `RETRYABLE_TYPES` 에 넣을지 결정한다.** 벤더 문서가 재시도
   대상으로 분류한 유일한 누락이고, 동시 연결 기본값이 10 이라 회의 열 개면 닿는다.
   *노력: 한 줄 + 목에서 429 를 내는 테스트 하나. 얻는 것: 동시성 한도에서 회의가
   죽지 않는다.*
4. **record/replay 프레임워크는 도입하지 않는다.** WebSocket 용 VCR 은 없고
   (mitmproxy 는 재생 자체가 불가), Soniox 는 능동적으로 토큰을 밀어내므로 요청-응답
   카세트로는 표현이 안 된다. 필요하면 **실세션 JSON 을 fixture 파일로 떨궈 목에
   먹인다.**
   *노력: (필요해질 때) 덤프 스위치 하나. 얻는 것: 새 의존 0, 실제 벤더 응답 모양 유지.*
