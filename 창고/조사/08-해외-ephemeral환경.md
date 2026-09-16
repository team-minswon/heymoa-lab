# 해외 1차 사례: 바꾼 걸 전체 시스템 상대로 띄워서 테스트하고 내리는 법

조사 기준: 조직이 직접 쓴 엔지니어링 블로그, 자사 저장소 문서, 자사 엔지니어의 컨퍼런스 발표만 인용한다. 벤더 마케팅 글(Signadot, Shipyard, Uffizzi, Release, Qovery, Okteto 등)은 링크하지 않는다. 조사일 2026-09-14.

---

## 0. 한눈에 보는 표

| 조직 | 규모(그들이 적은 것만) | 무엇을 띄우나 | 무엇을 공유하나 | 라우팅 방식 | 데이터 | 출처 |
|---|---|---|---|---|---|---|
| **Uber (SLATE)** | "thousands of services" | 바꾼 서비스(SUT)만. 환경당 서비스별 1버전·1인스턴스 | 나머지 의존성 전부 = **프로덕션 인스턴스**. DB·Kafka·캐시도 프로덕션 | Jaeger Baggage `request-tenancy` → Edge-Gateway가 config-cache 조회 → `routing-overrides` 주입 → 각 호스트의 host-routing-agent가 분기 | 프로덕션 DB에 **테스트 계정(Test-Accounts)** 으로 만든 테스트 엔티티를 씀. Kafka 클라이언트가 테넌시 인지. 필요한 서비스만 `slate.yaml`로 리소스 분리 | [Uber Blog 2022-10-20](https://www.uber.com/us/en/blog/simplifying-developer-testing-through-slate/) |
| **Uber (BITS, 2024)** | diff 1,000건당 인시던트 71% 감소(2023), 시도당 통과율 90%+ | SLATE의 후속. 테스트 샌드박스에 온디맨드 배포 | 프로덕션 | **OpenTelemetry** baggage로 라우팅 오버라이드 헤더 전파 | 기본은 **테스트 유저로 엔티티 스코프 제한**. 교차 엔티티만 논리 분리 DB 또는 tenancy 컬럼 | [Uber Blog 2024-08-22](https://www.uber.com/en-US/blog/shifting-e2e-testing-left/) |
| **Uber (멀티테넌시 기반)** | — | 위와 동일 개념의 일반화 | 프로덕션 스택 | OpenTracing/Jaeger 분산 컨텍스트 전파 | 데이터에 테넌시를 같이 심거나, 테넌시별로 분리 | [Uber Blog](https://www.uber.com/en-US/blog/multitenancy-microservice-architecture/) |
| **Lyft (staging overrides)** | 1000+ 엔지니어, 수백 서비스. 월 100+ 서비스가 offloaded deploy | 바꾼 서비스 1개(이상)를 **staging 안에** 배포하되 서비스 디스커버리에 등록 안 함(offloaded deployment) | staging 환경 전체(프로덕션과 같은 스택, 축소 규모, 가짜 사용자 데이터, 합성 트래픽) | OpenTracing `x-ot-span-context` baggage에 override 심음 → 사이드카 Envoy의 HTTP 필터가 `x-envoy-original-dst-host` 변조 → ORIGINAL_DST 클러스터로 전송 | staging DB를 **공유**. 별도 시딩 없음. staging에는 가짜 사용자 데이터와 합성 라이드 트래픽이 상시 돌아 데이터가 저절로 신선함 | [Lyft Eng 2021-12-16](https://eng.lyft.com/scaling-productivity-on-microservices-at-lyft-part-3-extending-our-envoy-mesh-with-staging-fdaafafca82f) |
| **Lyft (Context ID, 2세대)** | — | 위와 같음 | 위와 같음 | 클라이언트가 `Context ID` 헤더/쿠키/쿼리파라미터만 붙임 → Envoy 필터 `ContextRouter`가 Go 컨트롤 플레인 `ContextManager`에 gRPC로 물어봐 SHA→Pod IP 변환 | 위와 같음 | [Lyft Eng 2023-09-07](https://eng.lyft.com/building-a-control-plane-for-lyfts-shared-development-environment-6a40266fcf5e) |
| **DoorDash** | "hundreds of microservices" | **아무것도 안 띄운다.** 프로덕션 그 자체에서 테스트 | 프로덕션 전부 | 클라이언트가 `<L0:L1>` 테넌트 값을 HTTP 헤더로 → CDN에서 OpenTelemetry baggage로 변환 → 전 서비스 전파 | DoorTest 테넌트용 **별도 DB**를 만들고, 사용자 관련 테이블 전부에 `tenant-id` 컬럼 추가 + 쿼리 라우팅 레이어 | [DoorDash Eng 2022-03-03](https://careersatdoordash.com/blog/moving-e2e-testing-into-production-with-multi-tenancy-for-increased-speed-and-reliability/) |
| **Slack** | 2019년 말 550개 dev 환경 | **애플리케이션 전체**를 EC2 인스턴스 하나에 (2020년부터 온디맨드 provisioning) | 아무것도 공유 안 함 — 환경마다 자체 인프라(DB 포함)와 자체 Slack 서브도메인 | 공유 안 하므로 라우팅 문제 자체가 없음. `slack sync-dev`가 환경 하나를 예약하고 rsync | 환경마다 자체 DB. 프로덕션과 완전 분리 | [Slack Eng 2020-04-28](https://slack.engineering/development-environments-at-slack/) |
| **Monzo** | "thousands of microservices" | **아무것도 안 띄운다.** 바꾼 서비스만 로컬 실행 | 공유 staging 환경 | Devproxy가 로컬 서비스의 아웃바운드 요청을 가로채 staging으로 보내거나 가짜 응답으로 대체 | staging DB 공유 + 계약(contract) 녹화·재생으로 만든 가짜 엔드포인트 | [Monzo Blog 2022-06-24](https://monzo.com/blog/2022/06/24/redefining-our-microservice-development-process) |
| **Netflix (API, 2013)** | 1000+ 디바이스 타입 | **띄우지 않음.** 브랜치 3개가 고정 환경 3개에 자동 배포 | test / integration / staging 고정 환경 | 없음(브랜치→환경 고정 매핑) | 명시 없음 | [Netflix TechBlog 2013-08-14](https://netflixtechblog.com/deploying-the-netflix-api-79b6176cc3f0) |
| **Shopify (Spin)** | — | VM 하나에 여러 앱 + **앱마다 자기 MySQL·Elasticsearch 복제본** | 아무것도 공유 안 함 | 공유 안 하므로 라우팅 없음 | 앱마다 독립 DB. **데이터를 어떻게 채우는지는 공개 글에 없음** | [Shopify Eng 2022-07-05](https://shopify.engineering/shopify-isospin-cloud-development-tooling) |
| **GitHub (Codespaces)** | 저장소 13GB, 클론 20분 | 코드스페이스 하나에 개발 스택 전체. **사전 빌드 풀**에서 꺼내 씀 | 아무것도 공유 안 함 | 공유 안 하므로 라우팅 없음 | prebuild 시점에 마이그레이션 실행. **시드 데이터 언급 없음** | [GitHub Blog 2021-08-11](https://github.blog/engineering/infrastructure/githubs-engineering-team-moved-codespaces/) |
| **Airbnb** | — | CI에서 **서비스 딱 1개**. 의존성은 전부 목 | 무거운 통합 테스트는 **공유 staging 한 곳** | 없음(목 프레임워크) | **익명화된 운영 트래픽에서 자동 생성한 yml 픽스처** | [Airbnb Eng 2020-02-04](https://medium.com/airbnb-engineering/building-an-effective-test-pipeline-in-a-service-oriented-world-6968c513c6bd) |
| **AutoScout24** | — | **안 띄움.** "Dev and prod is enough" | 프로덕션 | 없음 | 명시 없음 | [Deger & Schlegel, Continuous Lifecycle 2015](https://www.slideshare.net/cdeger/building-microservices-in-the-cloud-at-autoscout24) |
| **GitHub (배포)** | — | **브랜치를 프로덕션에 직접 배포**, 확인 후 머지 | 프로덕션 | 없음 | 프로덕션 데이터 | [GitHub Blog 2012-08-29](https://github.blog/news-insights/deploying-at-github/) |
| **Shopify (릴리스)** | — | **안 띄움.** 트렁크 + 머지 큐 | 프로덕션 + 5% 카나리 티어 | 없음. Beta Flag로 shop 단위 롤아웃 | 프로덕션 데이터 | [Shopify Eng 2020-04-15](https://shopify.engineering/software-release-culture-shopify) |
| **Meta** | — | **안 띄움.** 사내 직원 → 2% → 100% | 프로덕션 | 없음. Gatekeeper 플래그 | 프로덕션 데이터 | [Engineering at Meta 2017-08-31](https://engineering.fb.com/2017/08/31/web/rapid-release-at-massive-scale/) |
| **Etsy** | 월 10억 페이지뷰, 한 달 517회 배포 | **안 띄움.** 지속 배포 | 프로덕션 | 없음. config flag로 코드가 "dark"로 상주 | 프로덕션 데이터 | [Code as Craft 2011-02-04](https://www.etsy.com/codeascraft/how-does-etsy-manage-development-and-operations/) |
| **Spotify** | — | **서비스 1개만.** 공유 테스트 환경을 안티패턴으로 규정 | 아무것도 공유 안 함 | 없음 | 테스트 안에서 **DB 컨테이너를 띄우고 픽스처로 채움** | [Spotify Eng 2018-01-11](https://engineering.atspotify.com/2018/01/testing-of-microservices) |
| **LinkedIn (2011)** | — | 바꾼 서비스만 로컬. 나머지는 외부 공유 환경 | 공유 환경 + **DB 한 개** | 없음 | **이름 붙은 테스트 계정**(Alfred, Bruce…)으로 분할. 충돌하면 계정을 더 만듦 | [LinkedIn Eng 2011-12-05](https://engineering.linkedin.com/developer-productivity/quick-deploy-distributed-systems-approach-developer-productivity) (현재 404, Wayback으로 확인) |
| **Stripe** | — | 개발자마다 devbox 하나 | 별도로 **공유 테스트 환경**도 있음(개발용 아님) | 없음 | devbox마다 테스트 데이터가 미리 적재된 DB, 상태는 EBS 볼륨에 영속 | [Soam Vasani, QCon Plus 2022](https://www.infoq.com/presentations/stripe-dev-env-infrastructure) |

세로로 읽으면 **네 갈래**다.

1. **요청을 격리한다** (Uber, Lyft, DoorDash) — 환경은 하나(프로덕션 또는 staging), 바꾼 서비스만 추가로 띄우고 헤더로 골라 탄다. 서비스 수가 많고 컨텍스트 전파 인프라가 이미 있는 조직. LinkedIn이 2011년에 도구 없이 손으로 하던 것의 자동화판이다.
2. **환경을 통째로 띄운다** (Slack, Shopify Spin, GitHub Codespaces, Stripe) — 애플리케이션이 한 대에 올라가는 조직. 전부 **오래 사는 환경이 썩는다**는 이유로 ephemeral로 갔다.
3. **띄우는 걸 하나로 줄인다** (Spotify, Airbnb의 CI 단계) — 서비스 하나 + 픽스처. 공유 테스트 환경을 아예 안티패턴으로 규정한다.
4. **아무것도 안 띄운다** (AutoScout24, GitHub 배포, Shopify 릴리스, Meta, Etsy, Netflix) — 프로덕션으로 바로 가고 카나리·피처 플래그로 노출을 통제한다.

---

## 1. Uber SLATE — 프로덕션 안에 만든 격리 구역

출처: [Simplifying Developer Testing Through SLATE, Uber Blog, 2022-10-20](https://www.uber.com/us/en/blog/simplifying-developer-testing-through-slate/) (Rohan Rathi, Ankit Srivastava, Alok Srivastava — Fulfillment 팀)

### 이름이 오해를 부른다

"Short-Lived Application Testing Environment"라는 이름과 달리, SLATE는 **환경을 새로 띄우는 게 아니다**. 그들의 문장:

> "In Uber, we primarily have production and staging as runtime environments. SLATE is essentially an isolation created inside a production environment, where test instances of services (SUT) can be deployed. The runtime environment of a SUT is always production."

즉 **프로덕션 안에 만든 논리적 격리**다. 띄우는 건 내가 바꾼 서비스(SUT, service-under-test)뿐이고, 나머지 의존성은 **진짜 프로덕션 인스턴스**를 그대로 쓴다.

> "SUT uses production instances of dependencies by default, for guaranteeing the best fidelity while ensuring production safety."

### 왜 만들었나 — 그들의 문장

공유 staging에 대한 불만 네 가지를 정확히 이렇게 적었다.

- 테스트 불안정성: *"So dependencies in staging environments may not be as updated as production. As a result, E2E testing in staging environments is not reliable and can be flaky."*
- 경합: *"They have to claim the staging environments of not only their service, but also of dependencies, which might not be feasible."*
- 프로덕션 안전성: *"But without any isolation, it is hard to make sure that the test will not impact data maintained by dependencies."*
- 비용: *"There is a cost of managing the staging environment. Staging databases, queues, computing resources etc. and their management, for every service adds to the bill."*

### 라우팅 메커니즘 — 정확히 어떻게 도는가

1. **테넌시를 헤더에 심는다.** Jaeger Baggage의 `request-tenancy` 키. 기본값은 프로덕션 테넌시이고, 테스트 요청은 `uber/test/slate/<SLATE_ID>` 형식.
   > "Jaeger Baggage is transparently propagated in a request call-tree, across services without being dropped."
2. **Edge-Gateway가 오버라이드를 주입한다.** 테넌시 스키마가 `uber/test*`로 시작하면 config-cache를 조회해 `routing-override`(SUT의 IP와 tchannel/HTTP2/HTTP 포트)를 찾아, 이걸 다시 Jaeger Baggage의 `routing-overrides` 키로 요청에 붙인다.
3. **각 호스트의 host-routing-agent가 분기한다.** 요청에 `routing-overrides`가 있고 그 안에 지금 호출하려는 서비스의 SUT 정보가 있으면 프로덕션 인스턴스 대신 SUT로 보낸다.
4. **서비스 코드는 아무것도 모른다.**
   > "Services treat every request equally whether it's production or test. There is no routing logic in services to decide between SUT and its production instances."

config-cache는 각 호스트에 동기화되는 인메모리 캐시다. 동기화가 깨지면 **프로덕션 인스턴스로 폴백**한다 — 즉 라우팅 실패의 기본 모드가 "테스트가 안 먹힘"이지 "프로덕션이 깨짐"이 아니다.

### 수명

> "each SLATE environment has TTL (**default**: 2 days) associated, after which all service deployments are terminated and resources are freed up"

TTL 만료 또는 수동 종료 시 routing-override 매핑, SUT 인스턴스, 기타 리소스가 회수된다.

### 데이터 — 여기가 핵심

SLATE는 **프로덕션 DB를 그대로 쓴다**. 대신 "테스트 엔티티"라는 개념으로 분리한다.

> "Test entities are created and updated in production databases or Kafka queues. But they are individually isolated from production entities and can be easily identified as test entities. Any mutations on test entities do not affect production entities."

강제 수단은 **사용자 계정**이다:

> "SLATE only allows to associate a test user. As a result, it enforces that a SUT can only receive requests for test entities and never for production entities."

Test-Accounts 서비스로 테스트 라이더·드라이버를 만들면, 그들이 만드는 자식 엔티티(트립, 주문)도 전부 테스트 엔티티가 된다. 진짜 기사가 테스트 호출을 배차받는 일이 구조적으로 막힌다.

**Kafka:** 클라이언트를 테넌시 인지형으로 고쳤다.
> "For producers, messages will be auto-tagged with proper tenancy info (based on the jaeger baggage in the request) routed to proper clusters automatically"
> 소비자 쪽: SUT면 자기 테넌시와 맞는 트래픽만 받고, SUT가 아니면 프로덕션·테스트 트래픽을 둘 다 받되 *"the expectation is it should be able to handle that traffic"*.

**비동기 워크플로(Cadence):** 태스크 리스트를 설정 파일/환경변수로 바꿀 수 있게 만들어, SUT를 띄울 때 별도 태스크 리스트를 주입한다.

**비동기 일반:** 이벤트가 트리거하는 흐름은 baggage가 끊긴다. 그들의 대응은 *"store the Jaeger Baggage info in the event payload"*.

**리소스 분리가 필요한 서비스:** 컴플라이언스·보안 이유로 프로덕션 리소스를 공유하기 싫은 서비스는 `slate.yaml`이라는 환경별 설정 파일로 DB·큐를 갈아끼운다. 이 경우에만 SUT의 런타임 환경이 production이 아니라 SLATE가 된다. 그리고 이 별도 리소스조차 대부분 여러 SLATE 환경이 **공유**한다.

### 부수 장치

- **로깅/메트릭/알림 전부 테넌시 인지.** *"Our alerting systems recognizes test traffic and does not page in case of failure"*
- **사용자 연결.** SLATE에 테스트 계정 집합을 묶으면 Edge-Gateway가 user-id를 보고 테넌시를 주입한다. 덕분에 **모바일 앱에서 그냥 테스트가 된다**.
- **Golden environment.** 팀이 자주 쓰는 조합(테스트 프로필, 같이 띄울 서비스, 사니티 테스트)을 템플릿으로 만들어 `slate clone`.
- **Routing-coverage 관측.** 요청이 SUT를 안 타고 프로덕션 인스턴스로 샜을 때를 잡아낸다.

### 그들이 스스로 적은 다음 단계

> "Some teams are experimenting with deprecation of staging environments for their service in favor of SLATE."

### 2년 뒤 — BITS

출처: [Shifting E2E Testing Left at Uber, Uber Blog, 2024-08-22](https://www.uber.com/en-US/blog/shifting-e2e-testing-left/)

SLATE의 후속이자 일반화. 이름이 **BITS (Backend Integration Testing Strategy)** — *"that enables on-demand deployment and routing to test sandboxes."*

라우팅 기반이 Jaeger에서 **OpenTelemetry**로 옮겨갔다:

> "We encode routing override headers as context baggage and implement the OpenTelemetry protocol in our RPC and client middlewares to propagate them across microservices."

공유 staging의 사인을 한 문장으로 다시 적었다:

> "At Uber, shared staging became too difficult to keep reliably usable for testing, because a single developer deploying a bad change could break the whole thing for everyone else."

**"Data Isolation"이라는 제목의 절이 있고, 거기 적힌 기본 전략이 이것이다:**

> "Most APIs are entity-scoped, meaning that access is scoped to a particular entity (i.e. user account). Using test users automatically limits the scope of side effects to that account."

엔티티 경계를 넘는 소수의 경우(알고리즘 매칭, Eats 장바구니)에만 두 전략을 쓴다:
> "Storage clients route testing traffic to a logically separated datastore"
> "Data is saved to the prod DB with a tenancy column; range-based queries also pass a tenancy identifier for filtering"

그리고 2년 운영하고 나서 내린 결론:

> "Getting the infrastructure right has always been the easier part of the problem of testing. Machine problems can be solved, but developers at Uber are very sensitive to degradations in productivity and experience."

**Uber가 적은 성과 수치** (이번 조사에서 숫자를 낸 몇 안 되는 사례): diff 1,000건당 인시던트를 2023년에 **71% 감소**, 테스트 시도당 평균 통과율 **90% 이상**.

---

## 2. Uber 멀티테넌시 — SLATE의 토대

출처: [Why We Leverage Multi-tenancy in Uber's Microservice Architecture, Uber Blog](https://www.uber.com/en-US/blog/multitenancy-microservice-architecture/)

SLATE보다 먼저 나온, 개념 정의 글. 요구사항 두 가지를 이렇게 못박았다.

1. **트래픽 라우팅**: *"Being able to route traffic based on the kind of traffic flowing through the stack."*
2. **격리**: *"Being able to reliably isolate resources between testing and production thereby causing no side-effects in business-critical microservices."*

테넌시 컨텍스트는 엣지 게이트웨이에서 붙고 요청 수명 내내 따라다녀야 한다. 예시 값:

```
"request-tenancy" : "product-foo/production"
"request-tenancy" : "product-bar/testing/shadow/SID5678"
```

**저장소 전략을 두 갈래로 제시한다**: 데이터 옆에 테넌시를 명시적으로 심어 같이 두거나(co-locate), 테넌시별로 데이터를 분리하거나. Kafka는 *"we can either transparently roll out a new topic for the tenancy or dedicate a separate Kafka cluster altogether for that tenancy."*

별도 테스트 스택에 대한 반대 논거를 그들의 문장으로:

> "Having to provision an entire stack for testing, along with all its datastores, message queues, and other infrastructure components, means additional hardware and maintenance costs."
> "A test stack is only useful if it is identical to its corresponding production stack... there is an additional burden on the infrastructure components to keep the stacks in sync."
> "As teams deploy their experimental and potentially buggy code to the test stack, those services may or may not be able to operate correctly, leading to frequently failing tests."

---

## 3. Lyft — 환경을 격리하지 말고 **요청**을 격리하라

### 3-1. 먼저: Lyft가 ephemeral 환경을 **버린** 기록

출처: [Scaling productivity on microservices at Lyft (Part 1), Garrett Heel, 2021-11-11](https://eng.lyft.com/scaling-productivity-on-microservices-at-lyft-part-1-a2f5d9a77813)

이 글은 이번 조사에서 가장 값진 자료다. Lyft는 **정확히 "온디맨드 전체 환경"을 6년 동안 운영했고, 그걸 죽였다.**

- **Devbox**(2016): 로컬 VM. `create/seed databases`까지 자동.
- **Onebox**: Devbox를 EC2 `r3.4xlarge`(16 vCPU, 122GiB)에 올린 것. **100개 이상의 서비스를 한 대에 띄워** 서비스 경계를 넘는 변경을 검증. PR마다 임시 Onebox를 띄워 통합 테스트도 돌렸다.

100명 엔지니어 시절에는 잘 돌았다. 1000명·수백 서비스가 되자 이렇게 됐다:

> "While these environments and testing capabilities were powerful and convenient, they reached a point of causing more harm than good."
> "Not only did spinning up this number of services for development require an enormous amount of effort to maintain and scale, but it impaired the productivity of developers at large by forcing them to constantly think in terms of the entire system rather than one component at a time."

무너진 축을 그들이 나눈 대로:

- **확장성**: *"it wasn't feasible to run the same observability tools across hundreds of environments. When something went wrong, it was difficult to pinpoint the exact cause (which of the 70 services running might be misbehaving?) and people tended to hit the 'reset' button a few times before giving up and testing on staging."*
- **유지보수**: 프로덕션/스테이징은 Kubernetes + 슬림 단일 프로세스 이미지로 갔는데, 개발 환경만 사이드카를 번들한 무거운 멀티프로세스 이미지에 남았다. *"Fires arose weekly from changes that impacted development environments in ways that did not affect staging or production."*
- **소유권**: *"Ownership of issues in developer environments was unclear."* 결국 Developer Infra 팀에 떨어지는데 그 팀은 애플리케이션 문제를 고칠 수 없었다.
- **비대해진 테스트**: 한 시간짜리 통합 테스트 스위트. 실측 결과 — *"Analyzing the integration tests for some of our most actively developed services uncovered that 80% or more of tests were either unnecessary (e.g., outdated or duplicates of existing unit tests), or could be rewritten to run without external dependencies in a fraction of the time."*

그리고 결론:

> "Maintaining the infrastructure to support these on-demand environments had simply become too expensive and would only worsen with time."

**대안으로 고른 세 가지**: (1) 로컬 단일 서비스 개발, (2) 공유 staging에서의 **격리된** 수동 E2E, (3) 프로덕션 배포 중에 돌리는 소수의 인수 테스트.

staging을 고른 이유도 적혀 있다:

> "Staging, on the other hand, was both easy to scale and a much more faithful representation of production. It provided the same logging, tracing and metrics capabilities to aid debugging."

덧: 로컬 개발(Part 2)의 데이터 처리도 적혀 있다 — 출처: [Part 2: Optimizing for fast local development, Scott Wilson, 2021-12-03](https://eng.lyft.com/scaling-productivity-on-microservices-at-lyft-part-2-optimizing-for-fast-local-development-9f27a98b47ee)

> "To ensure isolation of data, the datastores used by the service are started locally with fresh data each time."
> "A script is run at startup to create tables and insert any data needed for testing."
> "Teams are responsible for maintaining this test data set to allow proper testing of their features."

**로컬은 매번 새 DB, 원격 E2E는 공유 DB.** 두 층을 다르게 다룬다.

### 3-2. staging overrides (2021) — 메커니즘

출처: [Part 3, Matthew Grossman, 2021-12-16](https://eng.lyft.com/scaling-productivity-on-microservices-at-lyft-part-3-extending-our-envoy-mesh-with-staging-fdaafafca82f)

핵심 전환 문장:

> "We fundamentally shifted our approach for the isolation model: instead of providing fully isolated environments, we isolated requests within a shared environment."

3단계:

1. **Offloaded deployment** — staging에 배포하되 서비스 디스커버리에 등록하지 않는다. Kubernetes pod label에 `offloaded-deploy=true`를 붙이고 컨트롤 플레인이 이걸 걸러낸다. *"it guarantees that other users making requests to this service won't get routed through this (potentially broken) instance."* GitHub PR에 봇 커맨드로 만든다.
2. **오버라이드 메타데이터를 헤더에** — 이미 쓰던 OpenTracing 헤더 `x-ot-span-context`의 **baggage**에 자체 protobuf `Overrides`를 base64로 심는다. 새 전파 메커니즘을 만들지 않고 있는 트레이싱을 재활용한 게 핵심. *"Embedding an encoded form of our metadata inside the baggage allowed us to make quick progress because our request and tracing libraries already propagated it from one request to the next."*
3. **Envoy HTTP 필터** — 사이드카 Envoy에 decoder filter를 넣어 baggage에서 오버라이드를 읽고, Envoy의 `ORIGINAL_DST` 클러스터를 쓰기 위해 `x-envoy-original-dst-host` 헤더를 offloaded pod의 `ip:port`로 바꾸고 `route.set_cluster('original_dst_cluster')`를 호출한다. 이걸 하려고 Envoy 업스트림에 두 건을 기여했다: `tracing: add baggage methods to Tracing::Span`, `http: support route mutability`.

**staging 환경 자체의 성격:**

> "Our staging environment runs the same tech stack as production but with scaled-in resources, fake user data, and a synthetic web traffic generator. Staging at Lyft is a first-class environment where breached SLOs will page on-call engineers and developers will raise a SEV if the environment becomes unstable."

offloaded 인스턴스는 **일반 staging 배포와 완전히 같은 환경**을 쓴다: *"it talks to standard databases, egresses to other services, and can be observed by our standard metrics/logs/analytics stack."* 즉 **DB는 공유다. 새로 만들지 않는다.**

**결과 수치:**

> "We now have >100 unique services deploying offloaded deployments per month."
> "Onebox required users to spin up hundreds of containers and run bespoke seed scripts, stalling devs for >1hr before their environment was ready to test. With staging overrides, a user can have their PR in an E2E environment in <10 minutes."

**그들이 스스로 적은 함정 — 컨텍스트 전파가 제일 어려웠다:**

> "Unfortunately during the rollout of this project, we found context propagation was not as ubiquitous as we would've hoped. Our initial users frequently came to us saying their overrides weren't getting applied to their requests, and dropped traces were often the culprit."

Python gevent/greenlet, HTTP/gRPC, SQS 비동기 잡 각각에서 전파가 끊겼고, "헤더 없이 나가는 서비스"를 찾아내는 대시보드까지 만들어야 했다.

### 3-3. Context ID (2023) — 2세대

출처: [Building a Control Plane for Lyft's Shared Development Environment, Michael Meng, 2023-09-07](https://eng.lyft.com/building-a-control-plane-for-lyfts-shared-development-environment-6a40266fcf5e)

1세대의 문제는 오버라이드를 **개발자 노트북에서 도는 Electron MITM 프록시(ProxyApp)** 가 만들었다는 것. 노트북을 닫으면 환경이 사라졌다.

2세대는 그걸 중앙 컨트롤 플레인으로 옮겼다:

- **ContextRouter** — Envoy decoder filter. `Context ID` HTTP 헤더를 받아서
- **ContextManager** — Go 서비스. Context ID → 라우팅 오버라이드 매핑을 저장하고, Kubernetes API로 SHA를 pod IP로 변환해 돌려준다.

얻은 것:

> "This new control plane paradigm flipped the availability of staging overrides from ephemeral to durable... a San Francisco-based engineer can sleep well at night knowing that their teammate in Eastern Europe can still use the same Context ID sandbox environment."

**프런트엔드 프리뷰가 여기서 공짜로 나온다.** 이게 heymoa 같은 Next.js 팀에 가장 직접적인 부분이다:

> "All you need to do is specify your Context ID via a query parameter: for example, `applytodrive-staging.lyft.net?lyft_context_id=mmeng`. The query parameter design fit naturally into Lyft's infrastructure: it didn't require scaling TLS certificate management and avoided issues with SAML redirects."

Next.js 플러그인이 그 쿼리 파라미터를 보고 Context ID 쿠키를 심고, ContextRouter가 Cookie 헤더를 읽어 라우팅한다. **브랜치마다 도메인과 인증서를 늘리지 않으려고 쿼리 파라미터를 골랐다**는 이유가 명시돼 있다.

부가로 얻은 것:
- **MITM 필터**: Context ID에 옵트인 메타데이터가 있을 때만 요청을 가로채 ProxyApp으로 릴레이. 업스트림 응답을 한 줄로 목킹할 수 있다(응답 코드를 500으로 바꾸는 예제 포함).
- **PR 머지 전 인수 테스트**: 전에는 머지 후 staging 본배포를 상대로 돌아서 *"this sometimes led to bad code getting deployed and causing staging outages."* 이제 메시 안에서 나가는 요청에도 Context ID를 붙일 수 있으므로 머지 전에 offloaded 배포를 상대로 돌린다.

마지막 문장이 이 계열 전체의 요약이다:

> "Usage of context propagation for developer testing is growing rapidly among companies (DoorDash, Uber, Cruise/Yelp) managing complex microservice architectures."

(Cruise/Yelp에 대한 **1차 자료는 찾지 못했다.** Lyft의 언급이 유일한 근거다.)

---

## 4. DoorDash — 스테이징을 버리고 프로덕션에 테넌트를 만들었다

출처: [Moving e2e testing into production with multi-tenancy for increased speed and reliability, Santosh Banda, DoorDash Engineering, 2022-03-03](https://careersatdoordash.com/blog/moving-e2e-testing-into-production-with-multi-tenancy-for-increased-speed-and-reliability/)

이건 "ephemeral 환경을 안 만든다"의 가장 선명한 사례다. **환경을 아예 하나도 안 만든다.**

### 왜 staging을 고쳤지 않고 버렸나 — 그들의 문장

> "Because the staging environment had become less beneficial for e2e testing and fixing staging involved a huge effort, we decided to move e2e testing into the production environment."

"Why not fix staging?"에 대한 세 가지 답:

1. *"Adding observability and alerting over the e2e functionality in the staging environment involves an entire overhaul of all the services in the staging environment. Given there are hundreds of microservices in our stack, this requires huge development work and collaboration across the entire engineering organization."*
2. *"There is no readily available tool to simulate the production environment data in the staging environment. Moreover, a naive approach to copy the production environment data into the staging environment would easily result in PII ending up in the staging environment, breaking our compliance requirements."*
3. *"The development flow needs to be enforced so that the staging environment uses stable service versions and configurations that are the same as the production environment. Even though this is relatively easy to implement, this is a very significant cultural shift."*

staging이 죽어간 방식도 적었다 — **공유 staging의 전형적 사인(死因)**:

> "Since the staging environment doesn't impact real user functionality and the constant focus on the production environment, it became hard over time to develop such observability and alerting over the e2e functionality in the staging environment."
> "Given there are no service-level objectives (SLO) with the staging environment, many developers ended up deploying new, unstable service versions in the staging environment for individual service testing. This development flow resulted in the staging environment becoming even more unsuitable for e2e testing."

그리고 개발자들이 이미 프로덕션에서 각자 편법을 쓰고 있었다: 자기 사번 계정 allowlist, 테스트 유저를 만드는 애드혹 스크립트, 분석에서 테스트 유저를 걸러내는 커스텀 로직. *"Due to the nonstandard nature of these workarounds, developers spent a lot of time building/maintaining them."*

### 메커니즘

- 테넌트 값은 `<L0:L1>` 문자열. L0는 상위 제품 축(DoorDash, **DoorTest**, Drive, Storefront), L1은 하위 분류(예: developer sandbox).
- 모바일·웹 앱의 디버그 패널에서 테넌트 값을 설정 → **HTTP 헤더**로 모든 API 호출에 붙음 → **CDN 레이어에서 baggage 포맷으로 변환** → OpenTelemetry로 전 서비스 전파.

> "The tenant value identified by the string `<L0:L1>` is propagated across all the services through OpenTelemetry. Services can isolate data and define custom behavior based on the L0 and L1 tenant values."

### 데이터 — Uber와 갈리는 지점

Uber는 프로덕션 DB에 테스트 엔티티를 섞었다. DoorDash는 **DB를 물리적으로 갈랐다.**

> "We created a new database for the DoorTest tenant and added a new column to all user-related tables called `tenant-id`, which stores the string `<L0:L1>`. This step introduces physical isolation of the DoorTest tenant (L0) data and logical isolation of the L1 tenant's data."
> "We added a query routing layer to pick the correct database. All the queries are updated to add an extra filter for the `tenant-id` column based on the incoming request tenant information."

제약조건까지 테넌트별로 완화했다 — 테스트 유저마다 고유 전화번호를 찾을 필요가 없도록 DoorTest DB에서는 `phone_number`를 nullable로 바꿨다.

### 가드레일

- **CDN에서 헤더를 벗긴다**: 값이 `DoorTest`인데 클라이언트 IP가 VPN이 아니면 테넌트 헤더를 제거. (원래 staging이 갖고 있던 "VPN 밖에서 접근 불가" 속성을 재현한 것)
- **비즈니스 레벨 가드레일**: *"Test consumers cannot place orders with real stores. Similarly, real consumers cannot place orders with test stores."* 테스트 Dasher와 진짜 가게도 마찬가지.

### 결과

> "Given the production environment has a high focus on observability and alerting, the reliability of e2e testing is very high in contrast to e2e testing in the staging environment."
> "This eliminates the need for copying production data into the staging environment and the need for custom workarounds."

---

## 5. Slack — 반대 극: 환경 전체를 통째로 띄운다

출처: [Development Environments at Slack, Michael Deng, 2020-04-28](https://slack.engineering/development-environments-at-slack/)

Slack은 요청 격리를 안 한다. **애플리케이션 전체 복제본을 EC2 인스턴스에 띄운다.**

> "Slack's dev environments are copies of our application that live on remote servers — Amazon EC2 instances to be exact. These instances are configured to run the Slack application and the many services it depends on."
> "Each dev environment hosts its own Slack subdomain, which we can navigate to on our browser."
> "No changes in dev environments can impact real users because they use their own set of infrastructure (e.g. databases) isolated from production."

**성립 조건이 아키텍처다**: Slack은 (당시) 한 대에 올라가는 모놀리식에 가까운 애플리케이션이었다. Lyft의 Onebox(100+ 서비스)가 죽은 이유가 여기엔 없다.

### 규모의 궤적 — 그리고 반전

- 2014: 모두가 쓰는 **공유 dev 환경 1개**. *"If one person broke it, nobody else would be able to test their changes."*
- 2019년 말: **550개**. *"enough for every Slack engineer to attach to a different one"*
- 인스턴스당 환경 수는 계속 **줄었다** — 격리를 위해. 대신 EC2 비용이 늘었다.
- 2020: 추세가 **역전**. 온디맨드 provisioning 도입.

역전 이유를 그들의 문장으로:

> "these instances were statically managed, so lots of engineering hours were required to provision new ones and deprovision corrupt ones. To make matters worse, long-lived instances got gunked up over time and would stop behaving reliably."
> "Instead of keeping hundreds of instances running concurrently, we provision new instances when needed. Once developers are finished testing, their instances are automatically deprovisioned."

**"오래 사는 환경은 썩는다"** 가 ephemeral로 간 1차 근거로 명시된 몇 안 되는 사례다.

워크플로: `slack sync-dev`가 랜덤 dev 환경 하나를 **예약**하고 fswatch+rsync로 로컬 변경을 동기화. 프런트엔드 빌드(webpack)만은 **로컬에서** 한다 — 이유는 자원 경합이었다: *"One build would consume the memory of the entire instance."*

---

## 6. Monzo — 환경을 안 만들고, 로컬 + staging 라우팅 + 서비스 가상화

출처: [Redefining our microservice development process, Monzo Blog, 2022-06-24](https://monzo.com/blog/2022/06/24/redefining-our-microservice-development-process)

> "We run thousands of microservices at Monzo and our architecture allows us to continually deploy new and improved features for our customers to enjoy."

Devproxy의 두 기능:
> "Requests can be routed to services in our staging environment"
> "Support for service virtualisation, so that engineers can easily create fake endpoints"

**"엔지니어마다 전용 클러스터를 줘도 안 된다"** 를 명시적으로 적었다:

> "This suggests that even if we were to give each engineer a dedicated cluster, so that they could run all services concurrently we'd likely experience the same problem."
> "Whether we use Autopilot or have dedicated clusters, the challenge is the same. Many of the services which run within the development environment must be configured specifically for this environment."

즉 **문제는 컴퓨팅 자원이 아니라 "개발 환경 전용 설정"이 쌓이는 것**이라는 진단이다. 환경을 늘려봐야 설정 드리프트는 그대로다.

데이터 쪽 해법은 **계약 녹화·재생**: 녹화 모드에서 요청/응답을 contract로 인코딩하고, 엔지니어가 그걸 일반화해 가짜 엔드포인트로 만든다.

**그리고 이 글에는 "로컬 개발을 죽인 게 시드 데이터였다"는 기록이 있다:**

> "Most services require some form of configuration and the configuration required to run a service locally is often different to the configuration required in other environments. Also, many services depend on the existence of certain seed data."
> "This means a human not only has to initially define local configuration and seed data but maintain it as a service evolves."
> "After the engineer ran into this problem a few times they gave up trying to run their services locally, which understandably led to them losing all motivation to maintain the local configuration and seed data for their own services."

그리고 공유 staging으로 라우팅할 때의 위험도 적어뒀다:

> "If it's easier to route requests to the shared staging environment from services which are being actively developed then this may increase the risk of data becoming corrupt in staging"

**이건 Lyft/Uber/DoorDash가 택한 "공유 환경으로 요청 보내기"에 대한 가장 정직한 반대 논거**다 — 미완성 코드가 공유 DB를 더럽힌다.

---

## 7. Netflix — 브랜치가 곧 환경 (2013)

출처: [Deploying the Netflix API, Ben Schmaus, Netflix TechBlog, 2013-08-14](https://netflixtechblog.com/deploying-the-netflix-api-79b6176cc3f0)

오래된 글이라는 점을 감안해야 한다. 하지만 **"온디맨드 환경을 안 만드는 조직"의 1차 기록**으로는 유효하다.

장수 브랜치 3개가 고정 환경에 자동 배포된다:

> "Test branch — used to develop features that may take several dev/deploy/test cycles... The test branch gets auto deployed to a test environment, which varies in stability over time as new features undergo development and early stage integration testing."
> "Release branch — serves as the basis for weekly releases. Commits to the release branch get auto-deployed to an integration environment in our test infrastructure and a staging environment in our prod infrastructure."
> "Prod branch — ... Commits to the prod branch are auto-merged back to release and are auto-deployed to a canary cluster taking a small portion of live traffic. If the result of the canary analysis phase is a 'go' then the code is auto deployed globally."

**확신은 환경이 아니라 카나리에서 온다:**

> "we developed an automated process that compares 1000+ metrics between our baseline and canary code and generates a confidence score that gives us a sense for how likely the canary is to be successful in production."
> "canaries that get a high-enough confidence score after 8 hours are automatically deployed globally across all AWS regions."

그리고 이 접근의 철학:

> "Failing on a few canary machines is far superior to having a systemic failure across an entire fleet of servers."

### Netflix Zuul — 헤더 기반 라우팅은 쓰되, 개발 환경용이 아니다

출처: [How We Use Zuul At Netflix (Netflix/zuul wiki)](https://github.com/netflix/zuul/wiki/How-We-Use-Zuul-At-Netflix)

> "We can create a filter to route a specific customer or device to a separate API cluster for debugging."
> "We have an automated process that uses dynamic Archaius configurations within a Zuul filter to steadily increase the traffic routed to a small cluster of origin servers." (스퀴즈 테스트)

Lyft/Uber와 같은 기술(엣지에서 특정 트래픽을 다른 클러스터로)을 쓰지만, 목적이 **디버깅과 부하 시험**이지 PR 프리뷰가 아니다.

---

## 8. 나머지 1차 사례 — Shopify, GitHub, Zalando, Meta, Airbnb

### 8-1. Shopify Spin — 앱마다 자기 MySQL을 따로 띄운다

출처: [The Story Behind Shopify's Isospin Tooling, Misty De Méo, 2022-07-05](https://shopify.engineering/shopify-isospin-cloud-development-tooling)

Spin은 클라우드 VM 하나 안에서 여러 앱을 돌리는데, **공유 인스턴스를 쓰지 않는다.**

> "In order to maintain full isolation between applications—and to simulate the separately-networked services they would be talking to in production—neighbor apps within a single Isospin VM don't use the same installation of core services such as MySQL or Elasticsearch. Instead, we run one copy of these services for each app that needs it."

systemd template unit(`spin-svcs@`, `spin-init@`)으로 이 N개 복제를 싸게 만든다.

**왜 ephemeral로 갔나** — 출처: [The Journey to Cloud Development: How Shopify Went All-in on Spin, Don Kelly, 2022-06-09](https://shopify.engineering/shopifys-cloud-development-journey)

> "There are many dimensions to the state of an application, but for large Rails monoliths, it all boils down to the state of the database."
> "Migrations across multiple databases and caches needed to be unwound and new data needed to be created to validate a change."
> "Developers were often just abandoning state and spending extra time regenerating data for their environments."

즉 **DB 상태가 썩는 게 ephemeral로 간 이유**다. Slack의 "long-lived instances got gunked up"과 정확히 같은 진단이다.

출처: [Spin Cycle, Jen Spinney, 2022-08-04](https://shopify.engineering/sfn-team-cloud-development-spin)

> "And because Spin instances are lightweight and ephemeral, we don't run the risk of messing up long-lived development databases when experimenting with data migrations."

> **중요한 공백**: Shopify의 Spin 관련 글 네 편을 전수 확인했으나, **Spin 인스턴스의 MySQL에 데이터가 어떻게 채워지는지 설명한 글이 하나도 없다.** 시딩도, 픽스처도, 스냅샷 복원도 없다. 격리 모델은 상세히 공개했고 데이터 모델은 공개하지 않았다.

### 8-2. GitHub Codespaces — 사전 빌드 풀 + 마이그레이션

출처: [How GitHub's engineering team moved to Codespaces, Cory Wilkerson, 2021-08-11](https://github.blog/engineering/infrastructure/githubs-engineering-team-moved-codespaces/)

> "The GitHub.com repository is almost 13 GB on disk; simply cloning the repository takes 20 minutes."
> "The solution was a GitHub Action that would run nightly, clone the repository, bootstrap dependencies, and build and push a Docker image of the result."
> "Enter prebuilds: pools of codespaces, fully cloned and bootstrapped, waiting to be connected with a developer who wants to get to work."
> "For instance, with prebuilds we now prime our language server cache and gem documentation, run pending database migrations, and enable both GitHub.com and GitHub Enterprise development modes."

**핵심은 "미리 만들어 놓은 풀"** 이다. 요청이 오면 만드는 게 아니라, 이미 부팅된 것을 붙여준다. Slack의 `slack sync-dev`가 "랜덤 환경 하나를 예약"하는 것과 같은 패턴.

> **여기도 공백**: 개발 환경을 일회용으로 만드는 법을 길게 설명한 글인데 **시드 데이터의 양, 픽스처, DB 내용에 대한 문장이 한 줄도 없다.** 마이그레이션 얘기뿐이다.

### 8-3. Zalando — PR마다 Airflow 환경 + **뷰로 만든 데이터 환경**

출처: [Accelerate Apache Airflow Testing Through DAG Versioning, Hilmi Yildirim & Stefan Haase, Zalando Engineering, 2022-06-10](https://engineering.zalando.com/posts/2022/06/accelerate-apache-airflow-testing-through-dag-versioning.html)

이번 조사에서 **PR별 데이터 환경을 실제로 만든다고 적은 유일한 조직**이다. 그리고 복사하지 않는다.

> "Our main objective was to create a new Airflow environment once a pull request is opened on which the developed version of the pipeline can be tested in isolation."
> "Every Airflow environment also requires a data environment, otherwise conflicts on the data layer could occur during parallel feature development."
> "A new data environment initially is empty, i.e. the databases do not contain any data."
> "Instead of copying data, the script creates a view pointing to the respective test data."

**빈 데이터 환경 + 필요한 것만 뷰로 가리킨다.** 데이터 레이크 문맥이라 그대로 옮길 수는 없지만, "복사 대신 참조"라는 발상은 일반적이다.

### 8-4. Meta — 테스트마다 **임시 엔티티**, 저장소는 인메모리 복제

출처: [Autonomous testing of services at scale, Paul Marinescu, Engineering at Meta, 2021-10-20](https://engineering.fb.com/2021/10/20/developer-tools/autonomous-testing/)

> "However, we create separate ephemeral entities within the infrastructure for each test."
> "In-memory replicas are useful for common dependencies, such as storage."
> "If an appropriate service does not exist within the environment, requests can either go to a mock, go to an in-memory replica of a production system, get blocked, or be forwarded to the production environment, such as for read-only requests."

**의존성을 네 등급으로 나눈다**: 목 / 인메모리 복제 / 차단 / 프로덕션 전달(읽기 전용에 한해). 이게 이번 조사에서 본 가장 세밀한 "무엇을 공유할지" 결정표다.

### 8-5. Airbnb — 환경 대신 **픽스처**로 간다

출처: [Building an Effective Test Pipeline in a Service Oriented World, Joey Ye, 2020-02-04](https://medium.com/airbnb-engineering/building-an-effective-test-pipeline-in-a-service-oriented-world-6968c513c6bd)

Airbnb도 원래는 커밋마다 관련 서비스를 전부 띄웠고, 그걸 버렸다.

> "Each run required environment setup and tear down, which deployed all the related services to the private development environment."
> "It only deploys 1 service, while the prior one deploys the whole piece of services."
> "The mock framework used for mocking the dependent services allows you to define fixture data in yml format that includes a set of request and response pairs for a specific API."
> "It uses Staging as the test environment. This is the shared pre-production environment of Airbnb."

**2단 구성이다**: CI에서는 서비스 **하나만** 띄우고 의존성은 전부 yml 픽스처로 목킹, CD에서 무거운 통합 테스트는 **공유 staging 한 곳**에서 돌린다.

픽스처는 손으로 안 쓴다 — 출처: [Building Services at Airbnb, Part 4, Junjie Guan 외, 2020-09-30](https://medium.com/airbnb-engineering/building-services-at-airbnb-part-4-23c95e428064)

> "Furthermore, we built tools to generate fixture data easily based on anonymized production traffic, so as to eliminate any manual data creation and boost productivity."
> "It also leads to engineers experiencing unnecessarily heavy weight test setup. For example, spinning up dependent service and even dummy databases. Those heavy efforts are counter-productive."
> "API Data Factory is a mechanism for defining language-agnostic, schema-validated request and response fixtures, such as yaml files, in order to simplify the otherwise tedious and error-prone process of creating API data for mocking and testing."

**"익명화된 운영 트래픽에서 픽스처를 자동 생성"** 은 이번 조사에서 데이터 문제에 대한 가장 실용적인 1차 답이다. 운영 DB를 복제하지 않으면서 운영 데이터의 모양을 가져온다.

---

## 9. 「우리는 ephemeral 환경을 안 만든다」 — 반대 사례

요청대로 이쪽을 따로 모았다. **결론부터: 규모가 큰 조직일수록 PR별 전체 환경을 안 만든다.** 만들었던 곳(Lyft)은 죽였고, 나머지는 애초에 안 만들고 프로덕션 쪽으로 갔다.

### 9-1. AutoScout24 — "Dev and prod is enough"

출처: [Building microservices in the cloud at AutoScout24, Christian Deger (수석 아키텍트) & Wolfgang Schlegel, Continuous Lifecycle 2015](https://www.slideshare.net/cdeger/building-microservices-in-the-cloud-at-autoscout24) — 자사 엔지니어가 만든 발표 자료

슬라이드 17의 문구가 그대로:

> "Dev and prod is enough"

같은 슬라이드에 대체 수단이 나열돼 있다: **consumer driven contracts, shadow traffic, semantic monitoring, smoke tests / canary releases**. 곁들인 원칙은 "Be Bold" — 일찍 프로덕션에 가고, MTBF 대신 **MTTR을 최적화**한다.

이게 이번 조사에서 가장 짧고 가장 명시적인 반대 진술이다.

### 9-2. GitHub — 환경을 만드는 대신 **브랜치를 프로덕션에 배포**한다

출처: [Deploying at GitHub, Jake Douglas, 2012-08-29](https://github.blog/news-insights/deploying-at-github/)

> "Changes never get merged to master until they have been verified to work in production from a branch."
> "…small to moderate changes should be observed running correctly in production for at least 15 minutes before they can be considered reasonably stable."

후속: [Deploying branches to GitHub.com, Aman Gupta, 2015-06-02](https://github.blog/engineering/engineering-principles/deploying-branches-to-github-com/)

> "new code is always deployed from a pull request branch, and merged only once it has been confirmed in production"
> "production traffic patterns and datasets often trigger edge-cases that expose bugs"

**단서**: 2015년 글은 내부 pre-prod 티어(lab, garage, branch-lab)가 있다고 적는다. GitHub는 "pre-prod가 0"이 아니라 **"머지 전에 브랜치를 프로덕션에 배포한다"** 는 쪽이다.

### 9-3. Shopify — 트렁크 + 머지 큐 + 카나리 + Beta Flags

출처: [Software Release Culture at Shopify, Kate Neely, 2020-04-15](https://shopify.engineering/software-release-culture-shopify)

> "The Canary environment receives a random 5% of all incoming requests."
> "Typically releases happen via feature flags that we call 'Beta Flags' in our system. This allows changes to be rolled out on a per-shop basis, or a percentage-of-shops basis."
> "Once a fix has been prepared (either a fix-forward or revert), developers can fast track their fix to the front of the line with a single `/shipit --emergency` command."

더 이른 시점: [Automatic deployment at Shopify, Graeme Johnson, 2016-10-19](https://shopify.engineering/blogs/engineering/automatic-deployment-at-shopify) — 당시엔 staging도 카나리도 없었고, 카나리가 "on the radar"였다고 적혀 있다.

> ⚠️ **정정**: 인터넷에 널리 도는 "Shopify는 staging도 canary도 안 쓴다"는 인용문은 **1차 자료에서 확인되지 않는다.** 2020년 자사 글이 5% 카나리 티어를 명시한다. 쓰지 말 것.

### 9-4. Meta — 게이트는 환경이 아니라 **점진 롤아웃**

출처: [Rapid release at massive scale, Chuck Rossi, Engineering at Meta, 2017-08-31](https://engineering.fb.com/2017/08/31/web/rapid-release-at-massive-scale/)

> "First, diffs that have passed a series of automated internal tests and land in master are pushed out to Facebook employees."
> "we push the changes to 2 percent of production, where again we collect signal and monitor alerts"
> "we roll out to 100 percent of production, where our Flytrap tool aggregates user reports and alerts us"
> "Many of the changes are initially kept behind our Gatekeeper system, which allows us to roll out mobile and web code releases independently from new features"

> ⚠️ 이 글은 "우리는 staging이 없다"고 적지 **않는다.** 그냥 staging 얘기가 없다. "점진 프로덕션 롤아웃이 게이트다"로만 읽을 것.

### 9-5. Google SRE — 카나리가 존재하는 **이유가** 테스트 환경의 한계다

출처: [SRE Workbook Ch.16 "Canarying Releases", Alec Warner & Štěpán Davidovič 외](https://sre.google/workbook/canarying-releases/)

> "Even if your release pipeline is fully automated, you won't be able to detect all release-related defects until real traffic is hitting the service."
> "your test environments aren't 100% identical to production, and your tests probably don't cover 100% of possible scenarios."

이건 ephemeral 환경 논쟁에 대한 가장 짧은 반박이다: **환경을 아무리 잘 만들어도 프로덕션이 아니다.**

### 9-6. Etsy — 지속 배포 + config flag, 코드는 프로덕션에서 "dark"로 돈다

출처: [How does Etsy manage development and operations?, Chad Dickerson (CTO), Code as Craft, 2011-02-04](https://www.etsy.com/codeascraft/how-does-etsy-manage-development-and-operations/)
*(원 URL이 자동 조회에 403을 반환해 Wayback Machine 스냅샷으로 확인했다.)*

> "We practice continuous deployment and make small changes frequently to the site."
> "We use what we call 'config flags,' which are more or less an exact copy of what Flickr does … and a lot of the code for features runs 'dark' for days or weeks, and feature launches mean flipping a switch in the code."
> "In January (a month in which we did over a billion page views), code committed by 76 unique individuals was deployed to production by 63 different folks a total of 517 times."

### 9-7. 반대 사례의 반대 — Slack은 staging을 쓴다

출처: [Deploys at Slack, Michael Deng & Jonathan Chang, 2020-03-29](https://slack.engineering/deploys-at-slack/)

> "deploy the build to the staging servers and run an automated smoke test. Staging is a production environment that does not accept public traffic."

Slack은 dogfood → 약 2% 카나리 → 10/25/50/75/100% 순으로 간다. **"모두가 staging을 버렸다"는 서사는 사실이 아니다.**

---

## 10. 「프로덕션에서 테스트한다」 — 논지와 그 한계

### 10-1. Charity Majors

출처: [I test in production, Increment (Stripe 발행), 2019](https://increment.com/testing/i-test-in-production/)

> "Testing in production is a superpower. It's our inability to acknowledge that we're doing it, and then invest in the tooling and training to do it safely, that's killing us."
> "Once you deploy, you aren't testing code anymore, you're testing systems."
> "Every deploy, after all, is a unique and never-to-be-replicated combination of artifact, environment, infra, and time of day."
> "No pull request should ever be accepted unless the engineer can answer the question, 'How will I know if this breaks?'"

출처: [Testing in Production: Why You Should Never Stop Doing It, Honeycomb 블로그](https://www.honeycomb.io/blog/testing-in-production)

> "Every deploy is a test. In production. Every user doing something to your site is a test in production."
> "Your deploys are the cause of nearly all your failures, because they inject chaos into your system."
> "it looked just like production soooo I just dropped that table…"

출처: [Deploys Are The ✨WRONG✨ Way To Change User Experience, charity.wtf, 2023-03-08](https://charity.wtf/p/deploys-are-the-wrong-way-to-change-user-experience)

> "spoiler alert: everybody tests in production, whether they admit it or not"
> "You should deploy your code continuously throughout the day or week but wrap any large, user-visible behavior changes behind a feature flag."
> "Feature flags are a scalpel, where deploys are a chainsaw."
> "Deploys are an engineering task, but releases can be done by product managers"

> ⚠️ **중요한 단서.** Majors의 공개된 글은 **"staging을 없애라"가 아니다.** Increment 글에도 *"We tested it, we wrote a script, we rolled it out to staging and dogfood servers first"* 가 들어 있다. 그의 실제 논지는 (1) 어차피 다들 프로덕션에서 테스트하고 있다, (2) 그러니 그걸 인정하고 도구에 투자해라, (3) **배포(deploy)와 릴리스(release)를 피처 플래그로 분리해라** 다. "staging은 헛수고"라는 단정문은 3자 컨퍼런스 보도에서 나온 것이고 1차 글에서는 확인되지 않았다.

### 10-2. Cindy Sridharan

출처: [Testing in Production, the safe way, 2018-03-25](https://copyconstruct.medium.com/testing-in-production-the-safe-way-18ca102d0ef1)

> "While it's fair enough to suggest that all of the aforementioned differences aren't so much arguments against staging environments per se than anti-patterns to be avoided, it also follows that 'doing it right' often entails investing a copious amount of engineering effort to attain any semblance of parity between the environments."
> "For one thing, it minimizes — if not entirely eliminates — the need to maintain separate 'dev', 'test' and 'staging' environments which invariably then become dependencies to be kept in-sync with production."
> "sampling real traffic is the only way to reliably capture the request path."
> "Testing in production is by no means a substitute to pre-production testing nor is it, by any stretch, easy."

출처: [Testing in Production: the hard parts, 2019-09-29](https://copyconstruct.medium.com/testing-in-production-the-hard-parts-3f06cefaf592)

> "the goal of testing in production is to be able to detect problems that cannot be surfaced in pre-production testing early enough that a fully blown outage can be prevented from happening."
> "Users are interacting with the production environment at all times, so in a manner of speaking, production is already constantly being exercised."

### 10-3. Honeycomb 안에서도 의견이 갈린다

출처: [Ask Miss O11y: Pre-production Environments, Jessica Kerr, Honeycomb, 2022-04-20](https://www.honeycomb.io/blog/ask-miss-o11y-pre-production-environments)

> "You absolutely want observability in pre-production environments—local, dev, performance test, staging, CI, everywhere."

**"프로덕션에서 테스트한다"가 "pre-prod를 없앤다"와 같은 말이 아니라는 증거**로 쓸 것.

### 10-4. 실제로 스테이징을 없앤 조직

1차 자료로 확인된 건 **DoorDash 하나**다(4절). 그것도 "E2E 테스트 용도로서의 staging"을 버린 것이고, 대신 프로덕션 안에 `DoorTest` 테넌트와 **별도 DB**를 만들었다. 즉 **환경을 없앤 게 아니라 환경 경계를 데이터 레이어로 옮겼다.**

Uber는 스스로 "일부 팀이 실험 중"이라고만 적었다(1절 마지막 인용).

---

## 11. 공개 자료를 못 찾은 것

다음은 검색했으나 **1차 자료(자사 엔지니어링 블로그·자사 발표)를 찾지 못했다.** 벤더 블로그나 3자 요약만 나왔고, 그건 인용하지 않았다.

- **Cruise, Yelp** — Lyft가 "컨텍스트 전파를 쓰는 회사"로 이름을 언급했으나([출처](https://eng.lyft.com/building-a-control-plane-for-lyfts-shared-development-environment-6a40266fcf5e)), 두 회사 본인이 쓴 글은 못 찾음.
- **Figma, Notion, Linear** — 프리뷰/ephemeral 환경에 대한 자사 엔지니어링 글을 못 찾음.
- **Uber SLATE의 컨퍼런스 발표** — 블로그 글 외에 QCon/KubeCon 등 발표 자료를 못 찾음.
- **SLATE의 규모 수치** — 동시 환경 수, 사용 개발자 수 등이 글에 없음.
- **Monzo의 라우팅 메커니즘 세부** — Devproxy가 헤더를 쓰는지, 서비스 디스커버리를 바꾸는지 글에 안 적혀 있음.
- **Etsy의 테스트 데이터** — [Making It Virtually Easy to Deploy on Day One, John Goulah, 2012-03-13](https://www.etsy.com/codeascraft/making-it-virtually-easy-to-deploy-on-day-one/)이 그들의 개발 환경 글이다. 개발자마다 Chef로 프로비저닝한 VM 하나를 준다(*"Everyone gets a shiny new virtual machine with a working development version of the site."*). 그런데 **글 전체에 "database"라는 단어가 없다.**
- **Twitter/X** — [Push our limits: reliability testing at Twitter, 2014](https://blog.twitter.com/engineering/en_us/a/2014/push-our-limits-reliability-testing-at-twitter.html)에 tap compare(*"Sending production requests to instances of a service in both production and staging environments and comparing the results for correctness"*)와 dark traffic testing이 나오지만, **환경별 데이터 얘기는 없다.** 현재 이 URL은 blog.x.com으로 301되고 그쪽은 자동 조회를 막는다 — Wayback으로 확인했다.
- **Atlassian** — 엔지니어링 블로그 색인을 전수 확인했으나 개발 환경·ephemeral 환경·staging 데이터에 관한 글이 없다. 남는 건 제품 문서(Bitbucket/Confluence/Jira Data Center의 스테이징 서버 가이드)뿐이고, 그건 1차 엔지니어링 자료가 아니다.
- **Figma, Notion, Linear** — 이 질문에 대한 자사 1차 글을 못 찾음.
- **사내 DB 브랜칭 / copy-on-write** — **대형 조직의 1차 사례를 하나도 못 찾았다.** Zalando의 뷰 기반 데이터 환경이 가장 가깝고, Stripe의 EBS 볼륨은 브랜칭이 아니라 박스별 영속화이며, Zalando postgres-operator의 clone은 메이저 버전 업그레이드용 백업 복원이다. **이들은 DB를 복사하지 않는 쪽으로 문제를 풀었다.**
- **Vercel** — [프리뷰 배포 문서](https://vercel.com/kb/guide/full-stack-preview-deployments-on-vercel)는 있으나 **제품 문서이지 Vercel 자신의 내부 운영을 적은 엔지니어링 글이 아니다.** 1차 자료 기준에 미달해 본문에서 제외했다. (문서에는 *"Preview-scoped values are shared by default; use branch-specific values and separate backing resources when a preview needs isolated data"* 라고 적혀 있다 — 즉 **기본값은 공유**다.)
- **Shopify Spin의 DB 시딩** — Spin 관련 자사 글 4편 전수 확인. 격리 방식은 상세한데 **데이터를 어떻게 채우는지는 어디에도 없다.**
- **GitHub Codespaces의 시드 데이터** — 마이그레이션 얘기만 있고 데이터 내용에 대한 문장이 없다.

### 확인하지 못해 인용하지 않은 것 (참고용으로만 남김)

- **New York Times, KubeCon NA 2024 "Ephemeral Environment Practices — the Good, Bad, and Ugly"** — 세션 존재는 [CNCF 후기 글](https://www.cncf.io/blog/2025/01/15/platform-engineering-at-kubecon-cloudnative-na-2024-in-salt-lake-city/)로 확인했고 거기 인용된 한 줄은 *"As an NYT Engineer, PR-based ephemeral environments are provided by default for my application launched on the shared platform."* 이다. **발표 자료·영상을 못 구해 데이터 처리 방식은 모른다.**
- **Google 내부의 hermetic ephemeral SUT** — 구글 엔지니어 Carlos Arguelles의 **개인 Medium** 글([링크](https://carloarg02.medium.com/how-we-use-hermetic-ephemeral-test-environments-at-google-to-reduce-test-flakiness-a87be42b37aa))에 *"Data seeding becomes a first-class citizen of the SUT creation process: the infrastructure stands up the SUT, seeds the data into it, and then, and only then, do your tests run."* 라고 적혀 있다. **회사 소유 매체가 아니라 개인 블로그**이므로 1차 자료 기준에서 한 단계 낮다.
- **Axial Engineering의 PostgreSQL 18 `file_copy_method=clone` 기반 브랜치별 DB** — 자사 Medium으로 보이나 **세 경로로 시도해 본문을 확보하지 못했다.** 인용하지 않는다.
- **Cruise, Yelp의 컨텍스트 전파** — Lyft의 언급만 있고 본인들 글이 없다.

---

## 12. 데이터 문제 — 실제로 어떻게 푸는가

1차 자료를 놓고 보면 **아무도 "매번 새 DB"를 하지 않는다.** 다섯 갈래로 갈린다.

| 전략 | 누가 | 어떻게 | 대가 |
|---|---|---|---|
| **프로덕션 DB 공유 + 테스트 엔티티** | Uber | Test-Accounts로 만든 테스트 유저만 SUT에 연결 가능. 자식 엔티티도 자동으로 테스트 엔티티 | 모든 서비스가 "테스트 엔티티"를 알아야 함. 매칭 로직마다 가드 필요 |
| **테넌트 전용 DB + 전 테이블 tenant-id** | DoorDash | 별도 DB + 쿼리 라우팅 레이어 + 전 테이블 컬럼 추가 | 전 조직 스키마 변경. 제약조건까지 테넌트별로 갈림 |
| **공유 staging DB + 합성 트래픽으로 데이터 생성** | Lyft | staging에 가짜 사용자 데이터와 상시 라이드 시뮬레이터를 돌려 데이터를 스스로 신선하게 유지 | staging을 SLO 대상 1급 환경으로 운영해야 함(깨지면 온콜 호출) |
| **로컬은 매번 새 DB + 팀이 관리하는 시드 스크립트** | Lyft (로컬 개발) | *"the datastores used by the service are started locally with fresh data each time"* | *"Teams are responsible for maintaining this test data set"* — 시드 관리 부담이 팀에 남음 |
| **빈 데이터 환경 + 뷰로 참조** | Zalando | PR마다 데이터 환경을 만들되 비워두고, 필요한 테스트 데이터는 뷰로 가리킴 | 복사 안 하므로 쓰기 테스트에는 한계 |
| **테스트마다 임시 엔티티 + 인메모리 저장소 복제** | Meta | 목 / 인메모리 복제 / 차단 / 읽기 전용 프로덕션 전달 4등급 | 등급표를 의존성마다 유지해야 함 |
| **환경마다 자체 DB** | Slack | dev 환경마다 독립 인프라 | 환경 수만큼 비용. 오래 살면 썩음 |
| **환경마다 자체 DB** | Shopify Spin | VM 안에서 앱마다 MySQL·Elasticsearch를 **따로** 띄움(systemd template unit) | 어떻게 채우는지 공개 글에 없음 |
| **prebuild 때 마이그레이션만** | GitHub Codespaces | 나이틀리 Action이 클론·부트스트랩한 Docker 이미지를 만들고, prebuild에서 마이그레이션 실행 | 시드 데이터 언급 없음 |
| **DB를 안 씀 — 계약 녹화·재생** | Monzo | 의존성 응답을 녹화해 가짜 엔드포인트로 | 가짜가 실제와 갈라지는 순간 신뢰도 0 |
| **DB를 안 씀 — 운영 트래픽에서 픽스처 자동 생성** | Airbnb | 익명화한 운영 트래픽으로 yml 요청/응답 픽스처를 만들어 의존성을 목킹 | 목이므로 실제 통합은 공유 staging에서 따로 확인해야 함 |
| **공유 DB 하나 + 이름 붙은 테스트 계정** | LinkedIn (2011) | Alfred/Bruce/Carole/Diane… 계정을 나눠 씀. 충돌하면 **계정을 더 만듦** | 계정 상태를 남이 바꾸면 그대로 터짐 (본인들이 적은 사례) |
| **devbox마다 시드된 DB, 상태는 영속 볼륨에** | Stripe | 테스트 데이터가 미리 적재된 DB 인스턴스, EBS에 상태 유지 | 상태가 남으므로 결국 썩는 문제로 돌아옴 |
| **데이터 말고 트래픽을 복제** | Netflix, Datadog, Pinterest | 프로덕션 요청을 섀도잉/재생해 새 코드에 태움 | **상태를 가진 시스템엔 안 통한다**(Netflix가 직접 적음). 읽기 경로 위주 |
| **테스트용 백도어 API로 상태를 심음** | Zalando | 애플리케이션 유스케이스가 아닌 데이터 삽입 API를 따로 만듦 | 프로덕션에 테스트 전용 표면이 생김 |
| **합성하지 말고 프로덕션에서 찾음** | Booking.com | 조건에 맞는 실제 엔티티를 검색하는 사내 도구(`Give.me`) | 찾는 게 없으면 못 함. 읽기 시나리오 위주 |

### 추가 1차 인용 — 조직별

**LinkedIn (2011) — 공유 DB + 이름 붙은 테스트 계정.** 이 계열의 가장 오래된 기록이다.
출처: [Quick Deploy: A distributed systems approach to developer productivity, LinkedIn Engineering, 2011-12-05](https://engineering.linkedin.com/developer-productivity/quick-deploy-distributed-systems-approach-developer-productivity) — *현재 이 URL은 404다. Wayback Machine 스냅샷으로 확인했다.*

> "Most of the time, a developer is only modifying a handful of services. Our goal was that these should be the only services he deploys locally. Everything else should be deployed in an external shared environment."
> "One issue was that engineers were sharing the same database. We had developed a set of test accounts (Alfred, Bruce, Carole, Diane, etc) that all engineers used when testing their code."
> "we often ran into issues when someone would change Alfred's language to Japanese. Any other developer using Alfred would get a big surprise."
> "The solution to this was simple: we needed to create more test accounts."

**해법이 "격리"가 아니라 "계정을 더 만드는 것"이었다.** 15년 뒤 Uber가 Test-Accounts를 서비스로 만든 것과 같은 줄기다.

**Stripe — devbox마다 시드된 DB, 상태는 EBS에.**
출처: [Soam Vasani (Stripe), *Developer Environments at Stripe*, QCon Plus 2022-09-30](https://www.infoq.com/presentations/stripe-dev-env-infrastructure) — *Stripe 자사 엔지니어의 컨퍼런스 발표. 다만 InfoQ가 자동 조회를 막아 요약기를 거쳐 읽었으므로 인용 정확도는 한 단계 낮다.*

> "It runs a database instance that's preloaded with some test data."
> "We figured that we want to take out the stateful parts of the devbox and put them on a volume, on a persistent EBS Volume in this case."
> "Stripe also has a shared test environment. This is one environment that the company uses, and that you can deploy software into. It isn't a dev environment, there's no inner loop of development."

**Netflix — 데이터를 복제하지 말고 트래픽을 복제한다.**
출처: [Migrating Critical Traffic At Scale with No Downtime — Part 1, Netflix TechBlog, 2023-05-04](https://netflixtechblog.com/migrating-critical-traffic-at-scale-with-no-downtime-part-1-ba1c7a1c7835)

> "Replay traffic refers to production traffic that is cloned and forked over to a different path in the service call graph, allowing us to exercise new/updated systems in a manner that simulates actual production conditions."
> "The production and replay paths must have distinct and isolated data stores that are in identical states before enabling the replay of traffic."
> "Given the overall complexity of using replay testing with stateful systems, we have employed other techniques in such scenarios."

**마지막 문장이 중요하다** — 상태를 가진 시스템에는 이 기법이 안 통한다고 본인들이 적었다.

**Datadog — 합성 staging 데이터로는 부족해서 프로덕션 트래픽 섀도잉으로 갔다.**
출처: [How Datadog uses AI to build internal software delivery tools, Datadog Blog, 2026-07-01](https://www.datadoghq.com/blog/how-datadog-uses-ai-to-build-internal-software-delivery-tools-and-improve-system/)

> "Testing these changes against synthetics data in our staging environment wasn't foolproof enough; our teams needed a way to test against real production traffic."
> "A shadowing platform (or the act of shadow-testing) is a system that receives production traffic, duplicates these requests, and runs these duplicate requests through production services with read-only access."

**Pinterest — 샘플링한 프로덕션 요청을 재생한다.**
출처: [Pre-submit integration tests for ads serving, Nishant Roy, Pinterest Engineering, 2020-09-19](https://medium.com/pinterest-engineering/pre-submit-integration-tests-for-ads-serving-a07b5a12ea3f)

> "We log a small sample of all production requests to a Kafka topic. When running the test, we tail this topic, and send these requests to our test and golden hosts."

절대값을 검증하지 않고 **golden 빌드와 테스트 빌드를 같은 재생 트래픽에 태워 비교**한다. 공유 데이터 위에서 절대 정확성을 주장할 수 없기 때문이다.

**Spotify — 공유 테스트 환경 자체를 안티패턴으로 규정.**
출처: [Testing of Microservices, André Schaffer & Rickard Dybeck, Spotify Engineering, 2018-01-11](https://engineering.atspotify.com/2018/01/testing-of-microservices)

"Integrated Tests"의 징후로 이런 것들을 열거한다:
> "We spin up other services in a local testing environment"
> "We test against other services in a shared testing environment"
> "Changes to your system breaks tests for other systems"

그들의 대안:
> "We spin up a database, populate it, start the service, and query the actual API in the tests."
> "For adding new tests we just need to focus on messages and API fixtures"

**즉 "환경을 어떻게 띄우나"라는 질문 자체를 거부하고, 서비스 하나 + 새 DB + 픽스처로 내려간다.** 이번 조사에서 가장 급진적인 반대 입장이다.

**Zalando (2019) — 데이터가 어려운 이유.**
출처: [End to end microservices testing, Burim Shala, Zalando Engineering, 2019-02-21](https://engineering.zalando.com/posts/2019/02/end-to-end-microservices.html)

> "Our main problems were: Have a desired state of the system. This was hard because we didn't own all the systems."
> "The first one was solved by having an API that allows us to insert some data into the system which normally was not an application use case."

**테스트용 백도어 API**를 만들었다는 뜻이다.

**Booking.com — 데이터를 만들지 말고 프로덕션에서 찾는다.**
출처: [A few fun tools we built at Booking.com, Matthew Pennell, 2016-06-06](https://medium.com/booking-com-development/a-few-fun-tools-we-built-at-booking-com-7ef238d6056d)

> "A room in a hotel might seem like a simple thing to model, but in reality there are many different moving parts… so finding and testing every single edge case is a tough job. Give.me is our internal tool for quickly locating properties that fit a specific profile."

픽스처 접근의 **정반대**다 — 합성하지 말고, 조건에 맞는 실제 엔티티를 검색한다.

### 오래 사는 개발 DB는 썩는다 — 세 조직이 같은 말을 했다

- **Slack**: *"long-lived instances got gunked up over time and would stop behaving reliably."*
- **Shopify**: *"There are many dimensions to the state of an application, but for large Rails monoliths, it all boils down to the state of the database."* / *"Developers were often just abandoning state and spending extra time regenerating data for their environments."*
- **Shopify(다른 글)**: *"because Spin instances are lightweight and ephemeral, we don't run the risk of messing up long-lived development databases when experimenting with data migrations."*

**ephemeral 환경의 1차적 효용은 "PR별 격리"가 아니라 "DB 상태 리셋"이다.** 세 조직이 각자 그렇게 적었다.

### 아무도 안 하는 것

**운영 DB 복제를 테스트 환경에 붓기.** DoorDash가 이유를 명시적으로 적었다:

> "A naive approach to copy the production environment data into the staging environment would easily result in personally identifiable information (PII) ending up in the staging environment, violating our compliance requirements. These compliance requirements make the production environment data simulation difficult at the scale of DoorDash."

Lyft도 staging을 *"no production data"*로 정의했다([Part 1](https://eng.lyft.com/scaling-productivity-on-microservices-at-lyft-part-1-a2f5d9a77813)).

### 데이터가 제일 안 풀린 부분이라는 증거 — 일곱 조직이 직접 적었다

| 조직 | 그들의 문장 |
|---|---|
| DoorDash | *"There is no readily available tool to simulate the production environment data in the staging environment."* |
| Shopify | *"it all boils down to the state of the database"* |
| Uber (BITS) | *"Getting the infrastructure right has always been the easier part of the problem of testing."* |
| Monzo | *"After the engineer ran into this problem a few times they gave up trying to run their services locally"* (시드 데이터 유지 부담 때문에) |
| Datadog | *"Testing these changes against synthetics data in our staging environment wasn't foolproof enough"* |
| Netflix | *"Given the overall complexity of using replay testing with stateful systems, we have employed other techniques in such scenarios."* |
| Zalando | *"Have a desired state of the system. This was hard because we didn't own all the systems."* |

DoorDash는 staging을 **버린 이유 3개 중 1개**로 데이터를 꼽았다. Uber는 반대로 **데이터를 프로덕션에 남겨두는 쪽**을 골라서 이 문제를 회피했다 — 대신 Kafka 클라이언트, Cadence 태스크 리스트, 알림 시스템, 배차 매칭 로직을 전부 테넌시 인지형으로 고쳐야 했다.

즉 **데이터 문제는 "푼" 게 아니라 "어디로 옮길지" 고른 것**이다. 새 DB를 만들면 시딩·드리프트·컴플라이언스가 오고, 프로덕션 DB를 쓰면 전 서비스에 테넌시 가드가 온다.

---

## 13. 비동기 흐름 — 모든 사례가 같은 곳에서 새고 있다

이건 heymoa에 직접 걸리는 문제다(회의 종료 → 요약 흐름).

- **Uber**: *"Flows or requests which are triggered by asynchronous events, there is no direct injection of request-tenancy or routing-override keys in Jaeger baggage as it happens in synchronous requests. As a result, routing to SUT can break for such asynchronous requests."* 대응은 **이벤트 페이로드에 baggage를 실어 보내기**.
- **Lyft**: SQS 비동기 잡에서 컨텍스트 전파가 끊겨 *"We invested significantly to ensure that context propagation worked across various language idiosyncrasies (ex. Python gevent/greenlets), multiple request protocols (HTTP/gRPC), and through various async jobs/queues (SQS)."*
- **Uber Cadence**: 워크플로 태스크 리스트를 설정으로 빼서 SUT마다 다른 리스트를 쓰게 함.

**동기 요청은 헤더 하나로 풀리고, 큐를 건너는 순간 전부 수동 배선이 된다.** 세 조직 모두 같은 지점에서 같은 비용을 치렀다.

---

## 14. 서비스가 둘뿐인 팀이 가져갈 것 / 못 가져갈 것

전제: heymoa = 엔지니어 소수, 저장소 셋(Spring Boot / FastAPI / Next.js), ECS Fargate 태스크 넷, 쿠버네티스 없음.

### 14-1. 규모 때문에 성립하는 것 — 못 가져간다

| 기법 | 누가 | 성립 조건 | heymoa에 안 맞는 이유 |
|---|---|---|---|
| **요청 격리(헤더 라우팅)** | Uber, Lyft, DoorDash | 서비스가 수백~수천 개라 **전부 띄우는 게 물리적으로 불가능**할 때만 이득 | 서비스가 셋이다. **전부 띄우는 게 가능하다.** Lyft가 이 길을 간 이유(Onebox가 100+ 컨테이너라 1시간 걸림)가 여기엔 없다 |
| **서비스 메시 + Envoy HTTP 필터** | Lyft | 사이드카 프록시가 모든 서비스에 이미 깔려 있고, **Envoy 업스트림에 패치를 기여할 인프라 팀**이 있을 때 | Lyft는 이걸 하려고 `tracing: add baggage methods to Tracing::Span`과 `http: support route mutability` 두 건을 Envoy에 기여했다. 소수 인원이 감당할 항목이 아니다 |
| **컨트롤 플레인(ContextManager 류)** | Lyft | 오버라이드 조합을 여러 명이 공유·재사용해야 할 때 | 조합할 서비스가 셋이면 공유할 상태가 거의 없다 |
| **전 테이블 `tenant-id` + 쿼리 라우팅 레이어** | DoorDash | **프로덕션에서 테스트해야만 하는 이유**(관측성이 프로덕션에만 있음, staging 유지 비용이 수백 서비스 규모)가 있을 때 | heymoa는 staging 하나를 프로덕션과 같은 수준으로 유지하는 게 아직 가능하다. 스키마를 전부 뒤집을 이유가 없다 |
| **테넌시 인지 Kafka 클라이언트** | Uber | Kafka가 서비스 간 주 배선일 때 | heymoa에는 Kafka가 없다(DB 큐 + SQS 검토 중). 다만 **큐를 건너면 컨텍스트가 끊긴다**는 문제 자체는 똑같이 온다 → 14-2 참조 |
| **합성 트래픽 생성기로 staging 데이터를 상시 생산** | Lyft | 시뮬레이터를 만들고 유지할 팀이 있을 때. Lyft는 원래 **부하 시험용으로** 만든 걸 재활용했다 | 라이드 시뮬레이터급은 과하다. 다만 "회의 하나를 끝까지 굴리는 스크립트" 수준은 가치 대비 싸다 |
| **550개 환경 풀 / Spin / Codespaces 급 플랫폼** | Slack, Shopify, GitHub | 전담 개발자 생산성 팀 | 유지 비용이 얻는 것보다 크다 |

**한 줄 요약: 라우팅 기법은 전부 "서비스가 너무 많아서" 생긴 것이다. heymoa의 문제는 그게 아니다.**

### 14-2. 규모와 무관한 것 — 가져간다

**(1) 테스트 계정으로 엔티티를 격리한다 — Uber Test-Accounts**

> "SLATE only allows to associate a test user. As a result, it enforces that a SUT can only receive requests for test entities and never for production entities."

이건 인프라가 아니라 **도메인 모델 결정**이다. 규모가 작을수록 싸게 도입된다. 테스트 사용자가 만든 회의·녹음·요약이 전부 테스트 엔티티가 되게 하고, 매칭·집계·과금에서 배제하면 된다. DoorDash가 붙인 가드레일(*"Test consumers cannot place orders with real stores"*)의 heymoa 판은 "테스트 계정의 회의는 사용량 집계·알림에 안 들어간다" 정도.

**(2) 프런트엔드 프리뷰는 쿼리 파라미터로 — Lyft Context ID**

> "The query parameter design fit naturally into Lyft's infrastructure: it didn't require scaling TLS certificate management and avoided issues with SAML redirects."

브랜치마다 서브도메인·인증서를 늘리지 않는다. Next.js 플러그인이 쿼리 파라미터를 보고 쿠키를 심고, 엣지에서 그 쿠키로 백엔드를 고른다. **ALB 리스너 규칙 + 헤더 조건이면 Envoy 없이 같은 효과**가 난다 — heymoa 규모에서 이 기법의 값싼 버전이 그대로 성립하는 유일한 항목이다.

**(3) 배포와 릴리스를 분리한다 — Charity Majors, Shopify, Meta, Etsy**

> "Feature flags are a scalpel, where deploys are a chainsaw." / "Deploys are an engineering task, but releases can be done by product managers"

Etsy는 2011년에 *"a lot of the code for features runs 'dark' for days or weeks, and feature launches mean flipping a switch in the code"* 라고 적었다. **이건 인프라가 거의 필요 없다.** ephemeral 환경을 만들지 않기로 하는 조직들의 공통 대체 수단이 전부 이것이다.

**(4) "환경은 프로덕션이 아니다"를 전제로 둔다 — Google SRE**

> "your test environments aren't 100% identical to production, and your tests probably don't cover 100% of possible scenarios."

ephemeral 환경에 얼마를 투자하든 상한이 있다. 배포 후 관측(카나리든, 그냥 지표 감시든)에 같은 정도의 투자가 없으면 환경 투자만으로는 안전해지지 않는다.

**(5) 오래 사는 개발 DB는 썩는다 — Slack, Shopify**

> Shopify: *"Developers were often just abandoning state and spending extra time regenerating data for their environments."*

**ephemeral의 진짜 효용은 "PR별 격리"가 아니라 "DB를 리셋할 수 있다"는 것**이다. heymoa 규모에서 이건 "PR마다 환경" 없이도 얻을 수 있다 — `docker compose down -v` + 시드 스크립트 한 개면 된다. Lyft가 로컬에서 하는 게 정확히 그거다: *"the datastores used by the service are started locally with fresh data each time."*

**(6) 픽스처는 손으로 쓰지 말고 운영 트래픽에서 만든다 — Airbnb**

> "we built tools to generate fixture data easily based on anonymized production traffic, so as to eliminate any manual data creation"

운영 DB를 복제하지 않으면서 운영 데이터의 모양을 가져오는 유일한 검증된 방법이다. 소규모에서 오히려 더 쉽다 — 트래픽이 적으니 표본도 작다.

**(7) 컨텍스트는 큐를 건너지 못한다 — Uber, Lyft 공통**

> Uber: *"there is no direct injection of request-tenancy or routing-override keys in Jaeger baggage as it happens in synchronous requests. As a result, routing to SUT can break for such asynchronous requests."*
> 대응: *"store the Jaeger Baggage info in the event payload"*

heymoa의 "회의 종료 → 요약" 흐름이 정확히 이 지점이다. **어떤 프리뷰 방식을 고르든, 큐/스케줄러를 건너는 순간 배선이 끊긴다.** 두 조직 모두 이걸 미리 알지 못하고 롤아웃 중에 맞았다 — Lyft는 *"Our initial users frequently came to us saying their overrides weren't getting applied to their requests"* 라고 적었다. 이벤트 페이로드에 식별자를 같이 싣는 설계를 처음부터 넣는 게 싸다.

### 14-3. 갈리는 지점 하나

서비스가 셋이면 **"전체 스택 복제"가 실제로 가능하다.** Lyft·Uber·DoorDash가 요청 격리로 간 이유가 heymoa에는 없다.

그런데 Monzo가 남긴 반론이 그걸 되받는다:

> "This suggests that even if we were to give each engineer a dedicated cluster, so that they could run all services concurrently we'd likely experience the same problem."
> "Whether we use Autopilot or have dedicated clusters, the challenge is the same. Many of the services which run within the development environment must be configured specifically for this environment."

**병목은 컴퓨팅이 아니라 "개발 환경 전용 설정"이 쌓이는 것**이라는 진단이다. Lyft의 사인 기록도 같은 말을 한다 — 프로덕션은 Kubernetes + 슬림 이미지로 갔는데 개발 환경만 옛 구조에 남아 *"Fires arose weekly from changes that impacted development environments in ways that did not affect staging or production."*

즉 heymoa가 ECS 태스크 넷을 복제하는 ephemeral 환경을 만든다면, **그 환경 전용 설정이 몇 개나 생기는지**가 성패를 가른다. 프로덕션 태스크 정의와 갈라지는 설정이 늘어나기 시작하면 Lyft·Monzo가 간 길을 축소판으로 반복하게 된다.

