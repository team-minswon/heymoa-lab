# 외부 API 의존성을 실무에서 어떻게 테스트하고 환경별로 가르나 — 조사

조사일 2026-09-14. 01·02·03 이 의존 하나씩을 파고든 문서라면, 이것은 **다섯을 관통하는
방법론**이다. 겹치는 곳은 그쪽을 가리키고 다시 쓰지 않는다.

- WebSocket 을 어떻게 대체하나 → `01-실시간-STT.md`
- webhook 수신·서명·터널 → `02-webhook-비동기잡.md`
- OAuth 앱을 환경별로 어떻게 가르나 → `03-OAuth-환경분리.md`

---

## 1. 기록-재생 (record & replay)

### 1.1 도구 현황

`pushed` 는 2026-09-14 에 GitHub API (`/repos/{owner}/{repo}`) 로 읽은 최종 푸시 날짜다.

| 도구 | 대상 | 상태 (2026-09-14) | 기록 방식 | 저장 자리 |
|---|---|---|---|---|
| [vcrpy](https://github.com/kevin1024/vcrpy) | Python (`requests`·`urllib3`·`httpx`·`aiohttp`·`http.client`·`boto3`·`tornado`) | 살아 있음. pushed 2026-09-08, ★3.0k | 라이브러리 몽키패치 | YAML cassette |
| [pytest-recording](https://github.com/kiwicom/pytest-recording) | 위를 pytest 로 감싼 것 | 살아 있음. pushed 2026-07-20 | vcrpy 그대로 | 〃 |
| [okreplay](https://github.com/airbnb/okreplay) | JVM/Android, **OkHttp 전용** | **사실상 멈춤.** pushed 2022-08-29 (4년), archive 는 아님 | OkHttp Interceptor | YAML tape |
| [WireMock](https://wiremock.org/docs/record-playback/) record | JVM·standalone, 언어 무관 | 살아 있음. pushed 2026-09-11 | **역방향 프록시** | JSON stub mapping |
| [MockServer](https://www.mock-server.com/) | 언어 무관 | 살아 있음. pushed 2026-09-12 | 프록시 (Record & Replay) | JSON expectation |
| [mountebank](https://github.com/mountebank-testing/mountebank) | 언어 무관, http/https/**tcp**/smtp | 살아 있음. pushed 2026-09-12. 저장소가 `bbyars/` → `mountebank-testing/` 로 이전됨 | 프록시 (proxyOnce/Always/Transparent) | imposter JSON |
| [Polly.JS](https://github.com/Netflix/pollyjs) | JS (브라우저 fetch/XHR + Node) | **반쯤 멈춤.** pushed 2025-05-31, ★10.2k | fetch/XHR 어댑터 | 디스크 또는 localStorage |
| [mitmproxy](https://docs.mitmproxy.org/stable/concepts/protocols/) | 언어 무관, 프로세스 밖 | 살아 있음. pushed 2026-09-10, ★45k | 프록시 (정방향·역방향) | flow 파일 |
| [Prism](https://github.com/stoplightio/prism) | OpenAPI 기반 | 살아 있음. pushed 2026-09-03 | **기록 기능 없음** (README 로드맵에 `[ ] Recording/Learning Mode` 로 미체크) | — |

가르는 선은 **라이브러리를 패치하느냐, 프록시로 앞에 서느냐** 하나다.

- **라이브러리 패치형**(vcrpy, okreplay, Polly.JS): 설정이 없다. 테스트 코드에 데코레이터
  하나 붙이면 끝이고 네트워크도 안 탄다. 대신 그 라이브러리가 쓰는 HTTP 스택을 도구가
  알아야 한다. vcrpy 가 `aiohttp` 3.14 호환 깨져서 고친 것(#996), `httpx` 스트리밍이
  한때 안 됐던 것(#597)이 전부 이 성질에서 나온다.
- **프록시형**(WireMock·MockServer·mountebank·mitmproxy): 언어를 안 가린다. 대신 **주소를
  갈아끼울 수 있어야** 쓴다 — 벤더 URL 이 설정값이 아니라 코드에 박혀 있으면 못 쓴다.
  (heymoa 는 세 저장소 다 설정값이다 — 01·03 참조.)

### 1.2 무엇이 안 되나

**(a) WebSocket — 어느 도구도 제대로 못 한다.**

- mitmproxy 공식 문서가 프로토콜별 지원표에서 WebSocket 과 raw TCP 둘 다 replay 칸에
  **"Client or server replay is not possible yet."** 라고 못 박는다.
  (<https://docs.mitmproxy.org/stable/concepts/protocols/>)
  이유는 이슈 #5248 에 적혀 있다 — "This is a bit trickier than HTTP as there are multiple
  messages within a WebSocket flow and we need to figure out when to send them."
  HTTP 는 요청 1 : 응답 1 이라 카세트에 적을 게 자명한데, WebSocket 은 **언제 보낼지**가
  본문만큼 중요한데 그걸 적을 자리가 없다.
- vcrpy 는 2020년에 "websockets recording ?" 토론(#539)이 열렸다가 닫혔고 구현은 없다.
- WireMock 은 2026-01-08 에 WebSocket 모킹 PR(#3286)이 머지됐다. **다만 릴리스 노트상
  `4.0.0-beta.25` 에 처음 들어간 베타 기능**이고(릴리스 페이지 최신은 `4.0.0-beta.38`,
  2026-07-02), 2026-09-11 에도 "WebSocket upgrade requests were unconditionally accepted
  by Jetty's `WebSocketUpgradeFilter`, bypassing WireMock's stub matching entirely" 를
  고치는 PR(#3588)이 **열린 채**다. 게다가 이것은 **기록-재생이 아니라 손으로 쓰는 스텁**이다.
- 그래서 실무는 기록-재생을 포기하고 **대본을 읽는 가짜 서버**를 직접 쓴다. 01 §3–4 가
  그 결론이고, 지금 `dev/fake-pyannote`·`heymoa-ai/infra/fake-model` 이 그 형태다.

**(b) 스트리밍·SSE — 된다고 적혀 있어도 잘 깨진다. 그리고 깨지는 방식이 고약하다.**

vcrpy 열린 이슈 목록이 그대로 증거다.

| 이슈 | 내용 |
|---|---|
| [#989](https://github.com/kevin1024/vcrpy/issues/989) (2026-05, 열림) | "vcr implementation patches httpcore but doesn't handle sse stream" — FastMCP 상대로 **행(hang)** |
| [#927](https://github.com/kevin1024/vcrpy/issues/927) (2025-07, 열림) | `google-genai` + `aiohttp` 스트리밍이 카세트 재생 시 **무한 루프** |
| [#502](https://github.com/kevin1024/vcrpy/issues/502) (열림) | aiohttp 스트리밍이 최초 기록 때 실패 |

이 중 `#927` 은 이 저장소가 이미 한 번 겪은 병이다. `google-genai` 가 `iter_any()` 에서
`readline()` 루프로 바꿨는데, vcrpy 의 `MockStream` 은 **`content` 를 읽을 때마다 새
객체를 돌려줘서 커서가 안 움직인다.** 값은 맞다 — 첫 줄을 계속 정확히 돌려준다. 그런데
"끝나면 빈 것을 준다" 는 성질이 없으니 종료 조건이 영영 안 온다.
**목이 값만 흉내 내고 성질을 안 흉내 내면 테스트가 멈추는 게 아니라 안 끝난다.**

heymoa-ai 는 LLM 게이트웨이를 스트리밍으로 부르므로 이 함정의 정확한 사거리 안에 있다.

**(c) 비결정적 본문.**

카세트 매칭 기본값은 `(method, scheme, host, port, path, query)` 다. 본문이 매번 달라도
매칭은 된다 — 문제는 반대쪽이다. **요청 본문에 타임스탬프·UUID·nonce 가 들어가면**
`match_on` 에 `body` 를 넣는 순간 매번 미스가 난다. vcrpy 는 `before_record_request`
콜백으로 요청을 손봐서 저장하거나(`None` 을 반환하면 아예 안 적는다), `register_matcher()`
로 커스텀 매처를 다는 길을 준다. (<https://vcrpy.readthedocs.io/en/latest/advanced.html>)

Fowler 가 self-initializing fake 를 적을 때 이미 같은 주의를 달아뒀다 — "Some remote
services require unimportant parameters that vary between calls without affecting results.
These must be stripped from lookups."
(<https://martinfowler.com/bliki/SelfInitializingFake.html>)

**(d) 시크릿 스크러빙 — 여기가 제일 위험하다.**

기록-재생은 **응답을 저장소에 커밋하는 일**이다. `Authorization` 헤더, presigned URL 의
서명, OAuth `access_token`, webhook 본문의 개인정보가 그대로 git 에 들어간다.

vcrpy 가 주는 수단:

| 옵션 | 무엇을 지우나 |
|---|---|
| `filter_headers` | 요청 헤더 (`Authorization` 등) |
| `filter_query_parameters` | 쿼리스트링 |
| `filter_post_data_parameters` | POST 본문 파라미터 |
| `before_record_request` / `before_record_response` | 나머지 전부. 콜백으로 직접 변형 |

**응답 쪽은 기본이 아무것도 안 지운다.** `before_record_response` 를 직접 달지 않으면
`Set-Cookie`·토큰·본문 PII 가 다 남는다. 정책을 "기본 거부"로 두는 도구는 없다 — 지울
목록을 사람이 열거해야 하고, 벤더가 새 헤더를 추가하면 그날부터 샌다.

**(e) 카세트가 낡는다.**

Fowler 의 ContractTest 가 정확히 이 문제를 다룬다 — 계약 테스트는 "check that all the calls
against your test doubles return the same results as a call to the external service would.
A failure in any of these contract tests implies you need to update your test doubles."
(<https://martinfowler.com/bliki/ContractTest.html>) §4 에서 다시 본다.

### 1.3 LLM 호출 전용 도구가 있나

**전용 도구라고 부를 만한 건 하나다 — LangSmith 의 pytest 캐시.** 그런데 속은 vcrpy 다.

```bash
pip install -U "langsmith[pytest]"
LANGSMITH_TEST_CACHE=tests/cassettes pytest tests/my_llm_tests
```

"All requests will be cached to `tests/cassettes` and loaded from there on subsequent runs …
If you check this in to your repository, your CI will be able to use the cache as well."
(<https://docs.langchain.com/langsmith/pytest>)

즉 **LLM 전용 기록 포맷은 없고, 기존 VCR 에 LLM 워크플로를 붙인 것**이다. 그래서 §1.2(b)
의 스트리밍 함정을 그대로 물려받는다.

나머지 선택지:

| 도구 | 성격 | 비고 |
|---|---|---|
| [respx](https://github.com/lundberg/respx) | httpx 요청 목 (기록 아님) | `openai-python` 이 자기 테스트에서 `tests/respx2` 로 벤더링해 쓴다 (`pyproject.toml`) |
| [promptfoo](https://www.promptfoo.dev/docs/configuration/caching/) 캐시 | 디스크 캐시 (기록-재생 아님) | 기본 `~/.promptfoo/cache`, TTL 14일. 키는 provider·프롬프트 다이제스트·설정·컨텍스트 조합. **실패 응답은 캐시 안 한다**(재시도 가능하게) |
| [GPTCache](https://github.com/zilliztech/GPTCache) | **시맨틱** 캐시 (유사 프롬프트도 히트) | pushed 2025-07-11 — 1년 넘게 멈춤. 테스트용으로는 오히려 위험하다 (다른 입력에 같은 답을 주면 회귀를 못 잡는다) |
| LiteLLM 캐시 | 게이트웨이 레벨 캐시 | 테스트 도구가 아니라 운영 기능 |

---

## 2. 계약 테스트 (contract testing)

### 2.1 소비자·제공자가 **둘 다 우리 것**일 때 — heymoa-server ↔ heymoa-ai

여기는 Pact 가 설계된 바로 그 자리다. Pact 문서가 적합 조건을 열거한다:

> "You (or your team/organisation/partner organisation) control the development of both the
> consumer and the provider." / "The consumer and provider are both under active development."
> / "The provider team can easily control the data returned in the provider's responses."
> — <https://docs.pact.io/getting_started/what_is_pact_good_for>

heymoa 는 네 조건을 다 만족한다. 다만 Pact 를 실제로 쓰려면 **브로커(pact-broker /
PactFlow)와 `can-i-deploy` 게이트**가 배포 파이프라인에 들어와야 값을 한다. 소비자 하나
제공자 하나에 사람 한 명인 지금 그 운영비는 크다.

**JVM 쪽 대안이 하나 줄었다.** Spring Cloud Contract 는 2026-07-06 자로 Spring 프로젝트에서
빠졌다.

> "Spring Cloud Contract is no longer actively maintained. Stubborn.sh has taken over
> maintenance." — 저장소 README (<https://github.com/spring-attic/spring-cloud-contract>)

저장소는 `spring-cloud/` → **`spring-attic/`** 으로 옮겨졌고 GitHub 상태가 **archived** 다
(API `archived: true`, 2026-09-14 확인). 공식 블로그는 "The framework will be removed from
future Spring Cloud release trains" 이며 "we highly recommend planning your migration to
Stubborn.sh" 라고 적는다. 리드는 원 창시자 Marcin Grzejszczak.
(<https://spring.io/blog/2026/07/06/spring-cloud-contract-transition-to-stubbornsh>)
**정확한 EOL 날짜나 마지막 지원 Spring Boot 버전은 공지에 없다 — 확인 못 함.**

→ 2026년에 Spring Boot 프로젝트가 계약 테스트를 새로 도입한다면 Spring Cloud Contract 는
기본 선택지에서 빠진다.

**세 번째 길 — OpenAPI 를 계약으로 쓴다.** heymoa-server 는 이미 그 재료를 만든다:
`build.gradle.kts` 에 `restdocs-api-spec-mockmvc` 가 있어 **테스트가 통과해야 OpenAPI 가
나온다.** 문서가 코드에서 파생되므로 "문서만 낡는" 실패 모드가 구조적으로 없다. 이 산출물을
소비자 쪽 검증에 쓰는 것이 Pact 브로커를 새로 세우는 것보다 싸다.

### 2.2 제공자가 **외부 벤더**일 때 — 왜 계약 테스트가 안 먹히나

Pact 문서가 부적합 사례를 직접 열거한다:

> "Testing APIs where the team maintaining the other side of the integration will not also be
> using Pact." / "Testing APIs where the consumers cannot be individually identified (eg.
> public APIs)."

이유는 **Pact 가 양쪽 협조를 전제하는 도구**라서다. 소비자가 만든 pact 파일을 제공자
빌드가 받아 자기 코드에 태워야 검증이 성립한다. Soniox·pyannote.ai·OpenRouter·Google 은
우리 pact 파일을 돌려주지 않는다. 게다가 같은 문서가 두 번째 이유를 든다 — "the only way
to set up the right provider state is to use the very API that you're actually testing, which
will make the tests slower and more brittle." 즉 "이 잡이 실패한 상태" 를 만들려면 진짜
API 를 불러야 하고, 그러면 계약 테스트가 아니라 그냥 통합 테스트다.

**대신 쓰는 것 넷:**

| 방법 | 무엇을 하나 | 잡는 것 / 못 잡는 것 |
|---|---|---|
| **스키마 검증** (OpenAPI/JSON Schema) | 벤더 스펙을 우리가 들고, 실응답이 거기 맞는지 본다 | 필드 타입·필수값 변화는 잡는다. 의미 변화(같은 타입인데 뜻이 바뀜)는 못 잡는다 |
| **Prism validation proxy** | 실트래픽을 OpenAPI 로 검증하며 통과시킨다. `prism proxy spec.yaml https://vendor` | 스펙과 실물의 불일치. 벤더가 OpenAPI 를 안 주면 못 쓴다 |
| **주기적 계약 테스트** (Fowler) | 목이 주는 답 == 진짜가 주는 답 인지 하루 한 번 확인 | §4 |
| **PactFlow Bi-Directional** | 제공자 측 OAS 를 소비자 기대와 대조 | "the provider doesn't need to implement specific test code; they simply need to have their OpenAPI specification (OAS) in PactFlow" — 벤더 OAS 를 **우리가** 올려도 성립한다 |

**heymoa 기준 현실:** 다섯 중 OpenAPI 스펙을 공개하는 벤더가 몇인지는 **확인 못 함**
(각 벤더 문서를 스펙 파일 단위로 확인하지 않았다). 스펙이 없으면 위 1·2·4 는 전부
"우리가 관찰한 것을 스펙으로 적어 두는" 수작업에서 시작한다.

### 2.3 우리 것 ↔ 우리 것인데 **HTTP 가 아닌** 자리

heymoa-server ↔ heymoa-ai 사이에는 큐·webhook 같은 비동기 경로도 있다(메모리의 「일을
넘기는 자리」). Pact 는 여기도 "message pact" 로 덮지만, **pass-through API 에는 안 된다**고
문서가 적는다 — "Testing 'pass through' APIs, where the provider merely passes on the request
contents to a downstream service without validating them." 이 경우 진짜 계약은 downstream 에
있다.

**이미 이 저장소에 있는 것:** `heymoa-ai/tests/contracts.py` 가 `docs` 저장소의
`origin/main` 에서 계약 원본을 읽어 대조한다. 그리고 그 파일 docstring 이 이 조사에서
가장 중요한 문장을 이미 적어 뒀다 —

> "`REQUIRE_CONTRACT_TESTS`가 켜져 있으면 건너뛰지 않고 실패합니다. … 받아두고도 조용히
> 건너뛰면 검사가 도는 줄 알면서 안 도는 상태가 됩니다."

계약 테스트의 1번 실패 모드는 **틀린 답이 아니라 안 도는 것**이다. 아래 §4·§5 의 모든
게이트에 같은 규칙이 필요하다.

---

## 3. 스텁/목 서버 — 값 말고 **성질**

### 3.1 기능 비교

| | WireMock | MockServer | mountebank | Prism | MSW |
|---|---|---|---|---|---|
| 구동 | JVM 라이브러리 / standalone / Docker | Java·Docker·npm | Node·Docker | Node·Docker | 브라우저 SW + Node |
| 스텁 정의 | JSON / Java·Kotlin DSL | JSON / Java·JS DSL | imposter JSON + JS injection | **OpenAPI 에서 자동** | JS 핸들러 |
| 고정 지연 | ✅ `withFixedDelay` / `setGlobalFixedDelay` | ⚠️ 있다고 하나 API 이름은 **확인 못 함** | ✅ `wait` behavior | ❌ (문서에 없음) | ✅ `delay(ms)` |
| 랜덤/현실적 지연 | ✅ `withLogNormalRandomDelay`(median·sigma·maxValue) / `withRandomDelay`(uniform lower·upper) | ⚠️ 확인 못 함 | ✅ | ❌ | ✅ `delay('real')` ~100–400ms |
| **응답을 조금씩 흘리기** | ✅ **`withChunkedDribbleDelay(numberOfChunks, totalDuration)`** | ❌ 확인 못 함 | ❌ 확인 못 함 | ❌ | ❌ 확인 못 함 |
| 영원히 안 끝남 | ✅ (지연을 크게) | ⚠️ 확인 못 함 | ✅ | ❌ | ✅ `delay('infinite')` |
| 연결 끊기·쓰레기 응답 | ✅ `EMPTY_RESPONSE`, `MALFORMED_RESPONSE_CHUNK`, `CONNECTION_RESET_BY_PEER`, `RANDOM_DATA_THEN_CLOSE` | ✅ "Error / drop connection" 액션 | ✅ (`fault` / JS injection) | ❌ | ✅ `HttpResponse.error()` → `TypeError: Failed to fetch` |
| 기록-재생 | ✅ 역방향 프록시 | ✅ Record & Replay | ✅ proxyOnce/Always/Transparent | ❌ (로드맵 미구현) | ❌ |
| **기록한 실제 지연을 재생** | ❌ 확인 못 함 | ❌ 확인 못 함 | ✅ **`addWaitBehavior`** | — | — |
| 호출 검증 | ✅ `verify()` | ✅ Verifying Requests | ✅ | ❌ | ✅ (핸들러에서) |
| WebSocket | ⚠️ 4.0.0-beta 한정, 미완 (§1.2a) | ❌ 확인 못 함 | 원시 TCP 는 가능, WS 프레이밍은 직접 | ❌ | ✅ `ws.link()` |
| Pact 연동 | — | ✅ Pact Import / Export / Verify | — | — | — |

출처: <https://wiremock.org/docs/simulating-faults/>,
<https://www.mock-server.com/mock_server/getting_started.html>,
<https://www.mbtest.org/docs/api/proxies>,
<https://github.com/stoplightio/prism>,
<https://mswjs.io/docs/api/delay>,
<https://mswjs.io/docs/http/mocking-responses/network-errors>,
<https://mswjs.io/docs/api/ws/>

### 3.2 어느 상황에 어느 것

| 상황 | 고를 것 | 이유 |
|---|---|---|
| JVM 통합 테스트에서 외부 HTTP 를 가른다 | **WireMock** | 라이브러리로 JUnit 안에서 뜨고, fault 세트가 가장 두껍다 |
| 브라우저·Next.js 에서 API 를 가른다 | **MSW** | 서비스 워커라 앱 코드가 목의 존재를 모른다. WebSocket 도 유일하게 1급 지원 |
| 컨테이너로 로컬 전 스택에 꽂는다 | **WireMock standalone / MockServer / mountebank** | 언어 무관. compose 서비스 하나 |
| **지연을 진짜와 같게** 재현해야 한다 | **mountebank** | `addWaitBehavior` — "mountebank will add a wait behavior to the response with the same latency that the proxied call took" |
| HTTP 가 아닌 프로토콜(SMTP·raw TCP) | **mountebank** | http/https/tcp/smtp |
| OpenAPI 가 이미 있고 모양만 맞으면 된다 | **Prism** | 스펙에서 목이 공짜로 나온다. 대신 성질은 하나도 안 흉내 낸다 |
| 벤더 프로토콜이 특수하다 (STT WebSocket 등) | **직접 짠 가짜 서버** | 01 §3–4 의 결론 |

### 3.3 값만 맞는 목이 만드는 전형적 사고

| 사고 | 왜 목이 못 잡았나 | 어떤 도구가 재현하나 |
|---|---|---|
| 타임아웃 설정이 없거나 무한대인데 아무도 몰랐다 | 목이 늘 1ms 에 답한다 | WireMock `withFixedDelay`, MSW `delay('infinite')`, mountebank `wait` |
| 재시도가 없다 / 재시도가 폭주한다 | 목이 실패를 안 준다 | WireMock 시나리오(상태 전이) + fault |
| 커넥션 풀이 마르는데 부하 때만 드러난다 | 목이 즉답이라 풀이 안 찬다 | mountebank `addWaitBehavior` (**진짜 지연을 기록해서 재생**) |
| 응답 본문 중간에 연결이 끊기는 경로가 미처리 | 목이 늘 완전한 본문을 준다 | WireMock `MALFORMED_RESPONSE_CHUNK`, `withChunkedDribbleDelay` |
| **스트림 종료 조건이 없어 루프가 안 끝난다** | 목이 "끝" 을 안 흉내 낸다 | vcrpy #927 이 실제 사례 (§1.2b) |
| 클라이언트가 `TypeError: Failed to fetch` 를 에러 UI 로 못 바꾼다 | 목이 늘 HTTP 응답을 준다 (에러 UI 는 응답이 아예 없을 때 필요) | MSW `HttpResponse.error()` |

WireMock 의 dribble 문서가 의도를 한 줄로 적는다 — "useful for simulating a slow network
and testing deterministic timeouts." **타임아웃은 값이 아니라 시간의 성질이라, 시간을 안
흉내 내는 목으로는 영영 검증되지 않는다.**

제약 하나가 남는다 — **기록-재생으로 받아 온 프록시 응답에 chunked dribble delay 를 붙일
수 있는지는 확인 못 했다.** 검색 요약에는 "chunked delays cannot at present"(프록시 응답
한정) 라는 문장이 있었으나 WireMock 공식 문서의 `simulating-faults`·`proxying` 어느
페이지에서도 원문을 찾지 못했다. **기록-재생과 dribble 을 엮을 계획이라면 먼저 실물로
확인해야 한다.**

---

## 4. 큰 조직은 환경별 외부 API 를 어떻게 관리하나

### 4.1 "CI 에서 외부를 안 부른다" 는 표준인가 — 절반만

**표준인 쪽:** 일상 빌드에서는 안 부른다. Zalando 엔지니어링 블로그가 이유를 나열한다 —
외부 HTTP 서비스는 "Docker images from MockServer or WireMock" 로 흉내 내고, AWS 는
"mock AWS services with Localstack or Docker images provided by AWS", 그래서 "you can run
your tests offline - no Internet connection is needed" 이며 "It will simplify administrative
actions, cut costs and make your build offline."
(<https://engineering.zalando.com/posts/2021/02/integration-tests-with-testcontainers.html>)

같은 글이 §3.3 의 논지를 그대로 든다 — 목을 쓰는 이유가 속도만이 아니라 **"programmatically
simulate timeout from external services (e.g. by configuring MockServer to respond with a
delay that is bigger than the timeout set in your HTTP client)"** 와 "simulate HTTP codes that
are not explicitly supported by our application" 이라는 것. 진짜 벤더로는 타임아웃을 주문할
수 없다.

**표준이 아닌 쪽:** 그렇다고 진짜를 아예 안 부르지는 않는다. 별도 계층을 둔다. Fowler 의
ContractTest 가 그 계층의 정본이다:

> "These tests need not be run as part of your regular deployment pipeline... Often running
> just once a day is plenty."
> "A failure in a contract test shouldn't necessarily break the build in the same way that a
> normal test failure would."
> — <https://martinfowler.com/bliki/ContractTest.html>

즉 **두 계층 구조**다.

| 계층 | 언제 | 무엇을 부르나 | 실패하면 |
|---|---|---|---|
| PR/머지 빌드 | 매 커밋 | 목·카세트만 | 빌드 깨짐 |
| 계약/스모크 | 하루 한 번, 배포 후 | 진짜 벤더 (sandbox 또는 운영) | **빌드를 깨지 않고 알림.** 목을 갱신하라는 신호 |

Fowler 의 self-initializing fake 항목에도 같은 짝이 나온다 — Price 팀은 "a special test
suite to validate that saved values still matched live service responses" 를 따로 뒀다.
**녹음을 쓰는 팀은 녹음이 낡았는지 보는 검사를 반드시 따로 둔다.**

### 4.2 벤더 sandbox 를 환경마다 두나, 하나를 쓰나

**벤더 정책이 정한다. 우리가 고르는 문제가 아닌 경우가 많다.**

| 벤더 | 환경별 분리 | 근거 |
|---|---|---|
| Google OAuth | **정책상 의무에 가깝다** — "you must create separate projects in the Google Cloud Console for each deployment tier, such as development, staging, and production" | 03 §2(a) / <https://developers.google.com/identity/protocols/oauth2/policies> |
| Soniox | **sandbox 자체가 없다.** 실시간 진입점은 `wss://stt-rt.soniox.com/...` 하나. 무료 크레딧은 2025-10-27 폐지 | 01 §1 |
| pyannote.ai | sandbox 유무는 02 §5 참조 | 02 |
| AWS SES | 계정마다 sandbox 상태가 있고, **mailbox simulator 가 시나리오별 주소를 준다** | 아래 |
| OpenRouter (LLM) | 키 단위. 환경 분리는 키를 나누는 것 | — |

**AWS SES 는 이 문제의 모범 사례다.** 벤더가 "성질"을 주소로 노출한다:

| 시나리오 | 주소 |
|---|---|
| 정상 전달 | `success@simulator.amazonses.com` |
| 하드 바운스 (SMTP 550 5.1.1) | `bounce@simulator.amazonses.com` |
| 자동응답(OOTO) | `ooto@simulator.amazonses.com` |
| 스팸 신고 | `complaint@simulator.amazonses.com` |
| 억제 목록에 있는 주소 | `suppressionlist@simulator.amazonses.com` |

그리고 과금·평판 규칙이 명시돼 있다 (<https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html>):

- "You can use the mailbox simulator even if your account is in the Amazon SES sandbox."
- "they don't affect your daily sending quota" — 단 **"limited by your account's maximum sending rate"**
- "Emails that you send to the mailbox simulator don't impact your email deliverability or reputation metrics."
- ⚠️ **"For billing purposes, emails that you send to the Amazon SES mailbox simulator are the same as any other email you send using Amazon SES."** — 공짜가 아니다.
- 바운스 주소로 보내도 억제 목록에 안 들어간다. `bounce+label1@` 처럼 라벨을 붙여 VERP 매칭도 시험할 수 있다.

**비용·rate limit 을 어떻게 나누나 — 실무 세 가지:**

1. **키를 환경별로 나눈다.** 사용량 대시보드가 벤더별로 키 단위인 경우가 많아, 이것만으로
   "CI 가 얼마 썼나" 가 갈린다. Soniox 는 임시 키에 `client_reference_id` 를 묶을 수 있어
   사용 로그에 그 값이 남는다 (01 §1).
2. **CI 는 아예 못 부르게 한다.** heymoa-ai 의 `tests/evaluation/README.md` 가 이미 이 방식이다 —
   과금되는 계층을 `-m eval` 로 격리하고 `addopts` 가 기본 실행에서 뺀다. 그리고 같은 문서가
   실제 사고를 적어 뒀다: "표와 실제 폴더가 어긋난 적이 있고 그때 과금되는 111개가 기본
   실행에 그대로 걸렸다."
3. **비용 상한을 벤더 쪽에 건다.** 도구가 아니라 계정 설정이다. 다섯 벤더 각각의 상한 기능
   유무는 **확인 못 함**.

### 4.3 공개 사례로 확인한 것 / 못 한 것

| 확인함 | 출처 |
|---|---|
| 외부 HTTP 는 컨테이너 목으로 대체, AWS 는 LocalStack, 테스트는 오프라인 | Zalando (위) |
| 외부 대상 계약 테스트는 배포 파이프라인 밖에서 하루 한 번, 실패해도 빌드를 깨지 않는다 | Fowler ContractTest |
| 녹음을 쓰면 녹음 검증 스위트를 따로 둔다 | Fowler SelfInitializingFake |
| 부하 테스트 때 외부를 목으로 갈아끼우되 **요청이 부하 테스트 것인지 보고 동적으로 스위칭** | Zalando, Hoverfly 사용 (<https://engineering.zalando.com/posts/2021/03/building-an-end-to-end-load-test-automation-system-on-top-of-kubernetes.html>) |

**확인 못 함:** "환경마다 벤더 sandbox 계정을 따로 둔다 vs 공유한다" 를 정면으로 다룬
1차 엔지니어링 블로그는 찾지 못했다. 검색에 걸린 것 다수가 출처 없는 수치를 적는 콘텐츠
마케팅 글이라 인용하지 않았다. 위 표의 판단은 **벤더 공식 정책 문서**(Google, AWS, Soniox)
에서 역산한 것이다.

---

## 5. LLM API 를 테스트하는 것의 특수성

### 5.1 비결정성 — `temperature=0` 은 필요조건이지 충분조건이 아니다

**(a) 벤더 수준:** OpenAI `seed` 는 보장이 아니다 — "OpenAI's system will make a best effort
to sample deterministically… However, determinism is not guaranteed, and you should refer to
the `system_fingerprint` response parameter to monitor changes in the backend."
(<https://platform.openai.com/docs/guides/advanced-usage>). `system_fingerprint` 는 모델
가중치·인프라·설정 조합의 식별자이고 **벤더가 바꾸면 우리 통보 없이 바뀐다.**

**(b) 추론 엔진 수준 — 이게 더 근본이다.** Thinking Machines Lab 이 2025-09-10 에 낸
실측: Qwen3-235B-A22B-Instruct-2507 에 같은 프롬프트로 **temperature 0, 1000자 출력,
1000회** 샘플링했더니 **서로 다른 completion 이 80개** 나왔다. 앞 102 토큰은 전부 같고
**103번째 토큰에서 갈린다** (992개는 "Queens, New York", 8개는 "New York City").
원인은 GPU 부동소수 비결정이 아니라 **batch invariance 부재** — 커널 출력이 같이 묶인
배치 크기에 따라 달라진다. 세 커널(matmul·RMSNorm·attention)을 batch-invariant 로 고치자
"All of our 1000 completions are identical".
(<https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/>)

**결론:** 우리가 호스팅하지 않는 API 에서는 **바이트 동일 재현을 목표로 삼으면 안 된다.**
배치 크기는 벤더 서버의 다른 사용자 트래픽이 정한다. 우리가 통제할 수 없는 입력이다.

**OpenRouter 는 여기에 층이 하나 더 있다.** 같은 모델이라도 실행 provider 가 달라진다.
`order` 로 시도 순서를 정하고 `allow_fallbacks: false` 로 폴백을 끄면 한 provider 에
고정할 수 있고, `"deepinfra/turbo"` 같은 전체 슬러그로 특정 엔드포인트를 지정할 수 있다
(<https://openrouter.ai/docs/features/provider-routing>). **다만 `seed` 가 provider 간에
어떻게 동작하는지는 문서에 없다 — 확인 못 함.** provider 가 바뀌면 양자화·커널·배치 정책이
다 바뀌므로 seed 를 줘도 같은 답을 기대할 근거가 없다.

### 5.2 그래서 실무는 무엇을 하나

| 방법 | 무엇을 잡나 | 한계 |
|---|---|---|
| **캐시된 응답 / 카세트** | 배선·파싱·그래프 전이. "프롬프트가 바뀌면 실패" 라는 회귀 감지 | 모델 품질은 못 잡는다. 스트리밍에서 깨진다 (§1.2b) |
| **작은/싼 모델로 대체** | 경로가 도는가 | 큰 모델에서만 나는 출력 모양은 못 잡는다 |
| **가짜 모델 (대본)** | 계약 왕복, 타임아웃·실패·지연 같은 성질 | 출력 품질은 판정 대상이 아님 |
| **골든 데이터셋 + 규칙 기반 판정** | 결정적으로 채점 가능한 것(JSON 유효성, 필수 필드, 근거 인용 존재) | 자연어 품질은 못 잡는다 |
| **LLM-as-judge** | 자연어 품질 | 비싸고, 느리고, **판정자 자신이 비결정적이며 편향이 있다** |

**"결정적 시드" 는 실무의 답이 아니다.** §5.1 이 이유다. 실무가 쓰는 것은
**기록-재생(캐시)** 이다 — LangSmith 의 `LANGSMITH_TEST_CACHE` 가 하는 일이 정확히 그것이고,
카세트를 저장소에 커밋해 CI 가 쓰게 하라고 문서가 권한다.

### 5.3 LLM-as-judge 를 CI 에서 쓰나

**그대로 PR 게이트에 두지는 않는다.** 판정자 자체의 한계가 논문으로 정리돼 있다 —
Zheng 외, "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena" (2023-06, 최종
2023-12) 가 **position bias, verbosity bias, self-enhancement bias, limited reasoning
ability** 를 든다. 동시에 GPT-4 급 판정자는 "over 80% agreement, the same level of
agreement between humans" 라고 보고한다. (<https://arxiv.org/abs/2306.05685>)

**80% 일치는 "사람만큼 좋다" 인 동시에 "20%는 다르다" 이다.** 이 편차를 매 PR 의 통과·실패
판정에 그대로 얹으면, 통과한 PR 이 다시 돌리면 실패한다.

실무가 하는 배치:

- **PR 에는 결정적 검사만** — 스키마 유효성, 필수 필드, 금칙어, 지연 상한, 토큰 예산.
- **판정자는 별도 스케줄** — promptfoo 문서도 PR 은 프롬프트 경로가 바뀔 때만 돌리고
  무거운 스윕은 cron 으로 야간에 돌리라고 권한다. 게이팅은 JSON 출력을 파싱해
  `--fail-on-error` 나 통과율 임계로 직접 만든다.
  (<https://www.promptfoo.dev/docs/integrations/ci-cd/>)
- **캐시로 비용을 줄인다** — `PROMPTFOO_CACHE_PATH` 를 CI 캐시 키
  (`hashFiles('prompts/**', 'promptfooconfig.yaml')`)에 묶어 **프롬프트가 바뀔 때만 캐시가
  무효화**되게 한다. 동시성은 `-j 1` 로 rate limit 을 피한다.

**구체적인 임계값(예: "베이스라인 대비 몇 점 떨어지면 실패")을 제시하는 1차 출처는 찾지
못했다 — 확인 못 함.** 검색에 나온 수치들은 출처 없는 블로그 글이라 인용하지 않았다.
임계는 **우리 스위트의 실측 노이즈를 먼저 재고** 그 위에서 정해야 하는 값이다.

### 5.4 이 저장소에는 이미 있다

`heymoa-ai/tests/evaluation/README.md` 가 §5.3 의 배치를 이미 구현해 놓았고, 조사 결과보다
한 발 앞선 규칙이 둘 있다.

1. **"`LLM_API_KEY`가 없으면 건너뛰지 않고 실패한다. … 조용한 초록은 아무것도 안 돈 실행을
   통과로 읽게 한다."** — 이것이 `tests/contracts.py` 의 `REQUIRE_CONTRACT_TESTS` 와 같은
   규칙이다. 외부 의존 테스트의 1번 실패 모드는 **틀린 답이 아니라 조용한 건너뛰기**다.
2. **"케이스 하나는 회차당 한 번만 태운다. `Once`가 결과를 기억하고 실패도 결과로 기억한다.
   성공만 기억하면 실패한 케이스가 규칙 수만큼 다시 과금된다."** — 캐시 설계에서 실패를
   캐시할지가 비용을 가른다. promptfoo 는 **반대로** 실패를 캐시하지 않는다(재시도를
   허용하려고). 목적이 다르면 답도 다르다는 좋은 예다.

---

## heymoa 에 적용한다면

전제 — 지금 있는 것 (2026-09-14, 읽은 파일 기준):

- `dev/compose.yml`: `postgres` · `valkey` · **`fake-model`** · **`fake-pyannote`** · `server` · `ai-migrate` · `ai` · `web`.
  **Soniox·OAuth·S3·SES 는 로컬에 대역이 없다.**
- `heymoa-server/build.gradle.kts`: `okhttp3:mockwebserver`, `testcontainers`, `mockk`,
  **`restdocs-api-spec-mockmvc`** (테스트에서 OpenAPI 가 나온다). **WireMock 은 없다.**
- `heymoa-ai/pyproject.toml`: `testcontainers`, `ragas`, `langfuse`. **vcrpy·respx 없다.**
- `heymoa-ai/tests/`: `contracts.py`(계약 원본 대조) · `doubles/` · `replay/` · `evaluation/`(ragas + judge, `-m eval` 격리).

| 의존 | 무엇으로 대체하나 | 진짜는 언제 부르나 |
|---|---|---|
| **Soniox** (실시간 STT, WS) | 기록-재생은 포기한다(§1.2a). 대본 읽는 **가짜 WS 서버**를 `dev/compose.yml` 에 `fake-soniox` 로 추가 — `fake-pyannote` 와 같은 자리. 지연·중간 끊김·부분 결과 순서를 대본에 넣는다 | 로컬에서 사람이 붙을 때만(각자 키). CI 는 **절대** 안 부른다 — sandbox 도 무료 크레딧도 없어 첫 1초부터 과금 |
| **pyannote.ai** (비동기 잡 + webhook) | 이미 있는 `dev/fake-pyannote` 를 유지하고, **재시도 3회(즉시·1분·5분)와 10초 타임아웃**을 흉내 내게 보강한다. 이 성질을 안 흉내 내면 중복 webhook 처리 버그가 로컬에서 안 난다 | 하루 한 번 계약 스모크 1건. 실패해도 **빌드를 깨지 않고 알림** (Fowler §4.1) |
| **LLM 게이트웨이** (OpenRouter `/responses`) | 두 층으로 가른다. ① 배선·그래프 전이는 지금의 `fake-model` (성질 담당 — 이미 `delay`/`fail_on`/타임아웃 흉내가 `FakeModel` 에 있다). ② 출력 품질은 `tests/evaluation` 의 골든 케이스. **바이트 재현은 목표로 삼지 않는다**(§5.1) | `-m eval` 로만. PR 게이트에는 결정적 검사만 올린다. 판정자 스윕은 야간 스케줄 |
| **OAuth 3사** (Google·Linear·GitHub) | **`mock-oauth2-server` 컨테이너 하나**로 셋을 다 흉내 낸다(issuer 를 경로로 가름). 03 §4 결론이고, `application-test.yml` 이 이미 호스트를 갈아끼우고 있어 새 추상화가 필요 없다 | 로컬에서 진짜 흐름을 볼 때만, **환경별 dev 앱**으로 (03 §2a). Google 은 tier 분리가 정책상 의무 |
| **AWS S3 · SES** | S3 는 LocalStack/MinIO 컨테이너. **단 presigned URL 을 외부 벤더가 가져가는 경로는 MinIO 로 안 된다**(02 §3.1). SES 는 `LoggingInvitationEmailSender` 가 이미 대역이다 | SES 는 **mailbox simulator 주소**로 바운스·스팸신고·억제목록 경로를 dev 계정에서 실측 — 평판·일일 할당에 영향이 없다. 단 **과금은 된다** |

### 도구로 새로 들일 것 — 둘

| 들일 것 | 어디에 | 왜 |
|---|---|---|
| **WireMock** (JVM 테스트 의존) | heymoa-server | `mockwebserver` 로는 §3.3 의 성질을 못 준다. `withFixedDelay`·`MALFORMED_RESPONSE_CHUNK`·`withChunkedDribbleDelay` 가 pyannote/ai 호출의 타임아웃·재시도를 **결정적으로** 검증한다. Zalando 가 든 이유와 같다 |
| **vcrpy (+ pytest-recording)** | heymoa-ai, **비스트리밍 호출에만** | pyannote REST·S3 같은 요청-응답 1:1 경로. **스트리밍 LLM 호출에는 붙이지 않는다** — #927·#989 |

### 들이지 않을 것 — 셋

| 안 들일 것 | 이유 |
|---|---|
| **Pact 브로커** | 소비자 하나 · 제공자 하나 · 사람 하나. `can-i-deploy` 게이트의 운영비가 얻는 것보다 크다. `tests/contracts.py` + `restdocs-api-spec` 산출 OpenAPI 로 같은 자리를 이미 덮는다 |
| **Spring Cloud Contract** | 2026-07-06 자로 `spring-attic` 이동 + archived. "will be removed from future Spring Cloud release trains" |
| **외부 벤더 상대 계약 테스트(Pact)** | 벤더가 provider verification 을 안 돌린다. 상태를 만들려면 테스트 대상 API 를 불러야 한다 (§2.2). 대신 **스키마 검증 + 하루 한 번 스모크** |

### 규칙 둘 — 도구보다 이게 먼저다

1. **조용히 건너뛰면 실패시킨다.** `REQUIRE_CONTRACT_TESTS` / `LLM_API_KEY` 없으면 실패 —
   이 저장소가 이미 두 자리에서 쓰는 규칙이다. 새로 넣는 WireMock 스텁·카세트·스모크
   전부에 같은 규칙을 건다. **초록인데 아무것도 안 돈 상태**가 외부 의존 테스트의 1번
   실패 모드다.
2. **카세트·스텁을 쓰면 그것이 낡았는지 보는 검사를 같이 만든다.** Fowler 의 self-initializing
   fake 도, ContractTest 도, 같은 말을 한다. 하루 한 번, 빌드를 깨지 않고, 알림만.
   이게 없으면 §1.2e 대로 **우리 목만 통과하는 코드**가 쌓인다.
