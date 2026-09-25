# heymoa-lab

heymoa 한 벌을 **띄웠다 내립니다.** 여러 벌이 동시에 뜹니다.

```
./lab up                  빈 자리에 한 벌 (server·ai·web·postgres·valkey — 업체는 진짜)
./lab ls                  뭐가 떠 있나
./lab doctor 1            왜 안 되나
./lab down 1              내립니다 (볼륨까지)
```

도커가 도는 곳에서 그냥 돌립니다. 노트북이면 노트북에서, 나중에 EC2 면 거기 들어가서.
**원격 실행 껍데기가 없습니다** — 그게 없어야 두 곳에서 같은 것이 돕니다.

---

## 처음 한 번

```bash
cp secrets.env.example secrets.env    # 기본이 진짜 업체라 키가 필요합니다. 박스는 ./secrets.sh
./lab up                              # 키 없이: ./lab up --fake pyannote,soniox,llm
```

`server` 와 `ai` 는 옆 저장소(`../heymoa-server`, `../heymoa-ai`)의 **지금 작업 트리**를
그 자리에서 굽습니다. 첫 빌드는 gradle·uv 때문에 몇 분 걸리고, 두 번째부터는 캐시를 탑니다.

## 여러 벌이 왜 안 부딪히나

| | |
|---|---|
| 프로젝트 이름 | `compose -p heymoa-env-002` → 네트워크·볼륨·컨테이너 이름이 전부 갈립니다 |
| 포트 | `env-001` → `12101..12109`, `env-002` → `12201..12209`. `./lab ports N` |
| DB·캐시 | 환경마다 자기 컨테이너. **이름·포트·데이터가 갈립니다** — 다만 IP 로는 서로 닿습니다([L-48](결정사항.md#l-48)) |

환경 하나가 **1,720 → 1,796 MiB** 입니다. **한 수로 못 적습니다** — 회의를 한 번
돌리면 JVM 힙이 자라고(server 975), 그보다 **정점**이 더 중요합니다.

| | 환경 하나 | 두 벌 |
|---|---|---|
| 지금 쓰는 양 | 1,720 | 3,440 |
| **정점** (`memory.peak`) | **1,796** | **3,592** |
| `mem_limit` 합 | 2,952 | 5,904 |

🔴 **정점으로 셉니다.** 예전에 여기 `1,340` 이라고 적혀 있었는데 그건
`docker stats` 의 **지금 쓰는 양**이었습니다 — **컨테이너는 정점에서 죽습니다.**
그 수 하나 때문에 [L-31](결정사항.md#l-31) 의 「5벌」도 한 벌 많았습니다
([L-89](결정사항.md#l-89)). `mem_limit` 합도 `fake-soniox` 가 생긴 뒤로 낡아
**2,596** 에 멈춰 있었습니다.

(2026-09-15 실측 · `memory.peak` · web 제외 · 두 벌은 [L-115](결정사항.md#l-115) 에서 동시에 띄워 확인)

web 은 **기본으로 뜨고**(`--no-web` 으로 끕니다) `pnpm build && pnpm start` 입니다. 상한이
**3 GiB**(`WEB_MEM_LIMIT`)라 **한 벌 띄우는 것과 맞먹습니다.** 여러 벌 볼 거면 web 은 빼세요.

**디스크도 봅니다** — 모자라면 램은 볼 것도 없습니다.

| | | |
|---|---|---|
| 이미지 | **2.62 GB** (2026-09-15 실측) | 환경을 늘려도 **안 늘어납니다** |
| postgres 볼륨 | 78 MB | 환경마다 |
| `node_modules` | 659 MB | 환경마다, `--web` 일 때만 |
| 빌드 캐시 | GB 단위 | 작업 트리를 구울 때 |

기본 8 GiB 루트로는 빠듯합니다. 박스는 **20 GiB** 를 권합니다 —
[RUNBOOK B-1](RUNBOOK.md) 에 이유가 있습니다.

⚠️ **이 수는 잘 낡습니다.** 가짜를 하나 더하면(2026-09-15 `fake-soniox`) 바로 틀립니다.
`./lab doctor N` 끝에 지금 값이 나옵니다 — 문서보다 그쪽을 믿으세요.

## 노브

```bash
./lab set 1 PYANNOTE_MODE=failed     # 업체가 실패로 답한다
./lab set 1 PYANNOTE_DROP=1          # webhook 이 아예 안 온다
./lab set 1 PYANNOTE_SKEW=299        # 업체 시계가 299초 앞선다 (2026-08-19 실측)
./lab restart 1
```

`./lab save 1 이름` 으로 굳혀 두고 `./lab up --from 이름` 으로 다시 꺼냅니다.

## 관제 화면

```bash
node platform/server.mjs        # → http://127.0.0.1:7070
```

의존이 **0개**입니다 — node 내장 모듈만 씁니다. 하는 일의 전부가 `./lab` 을 대신 불러 주고
그 출력을 흘려보내는 것이라 프레임워크가 살 자리가 없습니다. 빌드 단계도 없습니다.

**상태를 따로 안 들고 있습니다.** 무엇이 떠 있나는 도커가, 환경별 노브는 `envs/*/.env` 가
정본입니다. DB 를 두면 그 둘과 어긋날 자리만 생깁니다. 남기는 것은 **누가 무엇을 했나**
하나뿐이고 `audit.jsonl` 에 덧붙입니다.

🔴 **기본은 루프백에만 붙습니다.** 이 화면은 환경을 띄우고 내리고 로그를 읽습니다.
비밀번호를 만들지 않는 대신 **공개하지 않습니다** — SSM 포트 포워딩으로 봅니다.

```bash
aws ssm start-session --target <instance> --profile heymoa \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["7070"],"localPortNumber":["7070"]}'
```

## 앞단 — 환경 하나를 주소 하나로

로컬에서는 포트로 충분합니다. 박스에서는 **공개 주소**가 필요합니다 — Vercel 이든
pyannote 든 우리를 되돌려 쳐야 하니까요.

```bash
export LAB_DOMAIN=realillust.com
export CF_TUNNEL_TOKEN=...        # 없으면 터널 없이 앞단만 뜹니다
./lab proxy up
./lab proxy sync                  # 환경을 띄우거나 내린 뒤 (무중단 reload)
```

```
https://env-001.realillust.com
  /v1/*  /ws/*  →  server
  그 외 전부                  →  web
```

**같은 출처가 되는 것이 핵심입니다.** CORS 사전 요청 · 쿠키의 SameSite·Secure·Domain 조합 ·
WebSocket `Origin` 검사 · 빌드에 백엔드 주소를 박는 일이 **한꺼번에** 사라집니다.

`cloudflared` 는 **아웃바운드로만** 연결합니다 — 박스의 보안 그룹에 인바운드 규칙이
하나도 필요 없고 고정 IP 도 필요 없습니다. TLS 는 Cloudflare 가 끝내므로 **박스에 개인키가
없습니다.**

---

## 밖으로 나가는 것 전수

코드에서 실제로 찾은 것입니다. **열네 갈래**이고 그중 둘만 진짜가 강제됩니다.
(2026-09-15 재확인 — 아래 「고친 것」)

| | 어디서 | 방향 | 기본 |
|---|---|---|---|
| Google OAuth | server | 아웃 + **리디렉션 인바운드** | 🔴 진짜만 |
| **S3** (audio) | server ×4 | 아웃 | 🔴 진짜만 — `endpointOverride` 가 없습니다 |
| pyannote | server | 아웃 + **webhook 인바운드** | 진짜 (`--fake pyannote` 로 가짜) |
| Soniox (전사) | server, wss | 아웃 | 진짜 (`--fake soniox` 로 가짜) |
| LLM 게이트웨이 | ai | 아웃 | 진짜 (`--fake llm` 으로 가짜) |
| Linear **OAuth 만** | server | 아웃 + 리디렉션 | 가짜 값으로 뜸 |
| GitHub **OAuth 만** | server | 아웃 + 리디렉션 | 가짜 값으로 뜸 |
| SES (초대 메일) | server | 아웃 | 꺼짐 — 로그만 찍습니다. 켜면 🟢 **MiniStack** — 엔드포인트 고정 · 롤에 `ses:SendEmail` 없음 · 배포·사전 점검 가드(L-158) |
| SQS | server | 양방향 | 🟢 **MiniStack** — 엔드포인트를 돌려서 운영 큐에 못 갑니다 |
| Langfuse | ai | 아웃 | 꺼짐 |
| Grafana Cloud OTLP | server(agent), ai | 아웃 | 꺼짐 |
| Linear API | **ai** | 아웃 | 🔴 **안 막혀 있습니다** — `EXTERNAL_WRITES_ENABLED` 를 받는 코드가 없습니다 |
| GitHub API | **ai** | 아웃 | 🔴 위와 같음 |
| GA4 · Vercel Analytics · Speed Insights | web | 아웃 | 🟢 `VERCEL_ENV=production` 일 때만 — **자동으로 꺼집니다** |

**인바운드가 필요한 것이 넷**입니다 — OAuth 리디렉션 셋과 pyannote webhook. 넷 다
`app.api.base-url` 에서 주소가 조립되므로 **앞단이 있으면 값 하나로 전부 해결됩니다.**

### 🔴 쓰기 권한은 server 가 받고, ai 가 씁니다

`application.yml` 이 요구하는 스코프입니다:

| | 스코프 | 뜻 |
|---|---|---|
| Google | `openid, profile, email` | 읽기만 |
| **Linear** | `read,write,`**`issues:create`** | **이슈를 만들 수 있습니다** |
| **GitHub** | **`repo`**`,read:user` | **저장소에 쓸 수 있습니다** |

**OAuth 왕복은 server 가 하고 토큰은 DB 에 남는데, 그 토큰으로 API 를 부르는 건 ai 입니다.**
그래서 `EXTERNAL_WRITES_ENABLED` 를 ai 에 건 것이 맞는 자리입니다 — 다만 **막은 것은
호출이지 권한이 아닙니다.** 토큰 자체는 계속 쓰기가 됩니다.

랩에서 진짜 Linear·GitHub 를 연결하려면 **dev 전용 OAuth 앱**을 따로 만드세요.
운영 앱의 토큰을 랩이 들면 가드 한 줄이 풀리는 순간 진짜 이슈가 생깁니다.

### 고친 것 (2026-09-15 코드 재대조)

| 틀렸던 것 | 실제 |
|---|---|
| 본문 「열한 갈래」 | 표가 **14행**이었습니다. 본문만 안 고쳤던 것 |
| `Linear OAuth+API \| server` | server 는 `api.linear.app/oauth/token` **하나뿐** — API 는 ai |
| `GitHub OAuth+API \| server` | server 는 `github.com/login/oauth/*` **둘뿐** — API 는 ai |

셋째가 중요합니다. server 도 API 를 부르는 것처럼 적어 두면 **「ai 가 직접 부른다」는
결함(#02)이 흐려집니다.** 부르는 곳이 하나라서 가드도 한 곳에 걸 수 있는 것입니다.

web 의 `cdn.heymoa.com`·`images.heymoa.test` 는 **msw 목과 테스트 픽스처**라 밖으로
안 나갑니다 — 확인했습니다.

## 무엇이 가짜인가

🔵 **2026-09-17 부터 기본이 진짜입니다.** 업체 셋은 `./lab up N --fake pyannote,soniox,llm` 으로
지목한 것만 가짜 컨테이너로 돌리고 주소를 그쪽으로 돌립니다. 요금이 나갑니다.

| | 기본 | 가짜로 |
|---|---|---|
| LLM | 진짜 (`GATEWAY_BASE_URL` 기본 openrouter + `LLM_API_KEY`) | `--fake llm` → `fake-model` |
| 화자 분리 | 진짜 pyannote | `--fake pyannote` → `fake-pyannote` |
| 전사 (Soniox) | 진짜 Soniox (`SONIOX_API_KEY`) | `--fake soniox` → `fake-soniox` |
| 메일 (SES) | 로그만 찍음 | `INVITATION_EMAIL_ENABLED=true` → MiniStack 에만 쌓임(`_ministack/ses/messages`). 엔드포인트는 compose 고정, 어기면 배포 failed(L-158) |
| Langfuse | 꺼짐 | 키 셋 |
| OTel | 꺼짐 | `OTEL_SDK_DISABLED=false` |
| **S3** | **없음 → 화자 분리가 통째로 안 됨** | 진짜 버킷밖에 없습니다 |
| **Google 로그인** | 가짜 → 로그인 못 함 | 진짜 클라이언트밖에 없습니다 |

**진짜밖에 길이 없는 것이 둘입니다.** 나머지 열셋은 전부 끄거나 가짜로 돕니다.

### S3 — 가짜가 안 되는 이유

S3 클라이언트가 네 곳(`S3AudioObjectStore` · `S3MergedAudioStore` · `S3MergedAudioSource` +
presigner) 인데 **어디에도 `endpointOverride` 가 없습니다.** SDK 가 무조건 진짜 AWS 를 봅니다.
MinIO·LocalStack 으로 못 바꿉니다.

그래서 **dev 전용 버킷**을 따로 둡니다 (`heymoa-audio-dev`, 7일 만료). 운영 버킷을 쓰지 않습니다.

> 참고: `SqsConfig` 에는 `endpointOverride` 가 **있습니다.** 같은 AWS 인데 한쪽만 됩니다.

비워 두면 조각 적재를 아예 안 해서 **안전합니다 — 대신 화자 분리가 조용히 안 돕니다.**
안 터집니다. `./lab doctor` 가 이걸 짚어줍니다.

### OAuth2 셋 — Google · Linear · GitHub

셋 다 **진짜 클라이언트가 필요합니다.** 그리고 셋 다 복귀 주소가 `app.api.base-url` 에서
조립되므로, 등록할 주소가 환경마다 다릅니다.

```
{API_BASE}/v1/auth/oauth2/callback/google      구글 로그인
{API_BASE}/v1/integrations/LINEAR/callback     Linear 연동
{API_BASE}/v1/integrations/GITHUB/callback     GitHub 연동
```

**앞단을 쓰면 `{API_BASE}` 가 `https://env-00N.realillust.com` 하나입니다.** 아홉 개를 한 번
등록해 두면 끝납니다. 앞단 없이 로컬 포트로 쓰면 `http://localhost:12101` … 로 아홉 개씩
세 벌을 등록해야 합니다 — 앞단을 쓰는 실용적인 이유 중 하나입니다.

**운영 클라이언트에 랩 주소를 넣지 마세요.** dev 전용을 따로 팝니다.
Linear·GitHub 는 없어도 서버가 뜹니다 — 다만 `compose.yml` 이 주는 가짜 값으로 뜨고
연동 버튼만 안 됩니다. (예전에는 `application-local.yml` 이 그 가짜를 갖고 있었는데,
APP-640 이 랩을 `dev` 프로필로 옮기면서 제품에서 걷어내고 랩이 줍니다.)

### 진짜 pyannote

업체가 결과를 **webhook 으로 되돌려 칩니다.** 우리 주소가 인터넷에서 닿아야 합니다.
`--origin public` 으로 띄우면 `APP_API_BASE_URL` 이 `LAB_ORIGIN`(`https://env-00N.realillust.com`)
을 따라가므로 따로 할 일이 없습니다. 로컬 주소로 띄운 환경은 webhook 이 못 돌아옵니다.

⚠️ **진짜를 붙이면 잃는 게 있습니다.** 웹훅 유실·시계 어긋남·업체 실패는 진짜로는
만들 수가 없습니다. `fake-pyannote` 의 노브가 싼 대체품이 아니라 **진짜가 못 주는 것**입니다.

### Langfuse

기본은 끕니다. 키가 비면 대조 태스크를 **아예 안 띄웁니다** — 경고가 안 쌓입니다
(`test_추적을_안_켜면_대조_태스크를_안_띄운다` 가 그 자리를 지킵니다).

켜면 Langfuse 의 `production` 라벨을 진짜로 끌어옵니다 → **남이 프롬프트를 고치면
어제 띄운 환경의 답이 오늘 바뀝니다.** 프롬프트 자체를 볼 때만 켜세요.

### OTel (Grafana Cloud)

2026-09-14 실측: 로그 **308 B/s** (한도 5 MB/s 의 0.006%), 트레이스 **21.5 KB/s** — **70배**.

```bash
./lab set 1 OTEL_SDK_DISABLED=false OTEL_LOGS_EXPORTER=otlp   # 로그만. 가볍다
./lab set 1 OTEL_TRACES_EXPORTER=otlp                          # server↔ai 왕복을 쫓을 때만
```

`deployment.environment=env-00N` 이 자동으로 붙습니다. 알림 규칙에 environment 필터를
먼저 넣으세요 — 안 그러면 dev 가 운영 알림을 울립니다.

---

## 밟았던 것들

`./lab doctor N` 이 이걸 전부 짚습니다. 전부 2026-09-14 에 실제로 밟은 것입니다.

| 증상 | 진짜 원인 |
|---|---|
| postgres 가 깨끗한 볼륨에서 `exit 1` | PG18 의 마운트 자리는 `/var/lib/postgresql` 이다. `/data` 가 아니다 |
| server 가 영원히 unhealthy, 로그엔 `Started ApplicationKt` | actuator 를 8081 에 두는 건 **dev·prod**이다. local 은 8080 |
| ai 가 계속 `Created` | server 가 healthy 가 되기를 기다린다 (`depends_on`) |
| 화자 분리가 조용히 안 됨 | `AUDIO_S3_BUCKET` 이 비었다 |

---

## 막아둔 것

랩이 운영을 건드릴 수 있는 자리를 찾아 닫았습니다. **그리고 닫힌 채로 있는지 검사합니다.**

```bash
./lab safety 1
```

막은 것은 한 번이고 **풀리는 것은 언제든지**입니다 — 설정 한 줄, 환경변수 하나면 도로
열리는데 열린 것을 알아챌 방법이 없었습니다. 그리고 열려 있을 때 나는 일은 전부
**되돌릴 수 없는 것**들입니다.

🔴 **설정 파일을 안 읽습니다.** 돌고 있는 컨테이너에 직접 묻습니다 — compose.yml 이
맞아도 `lab set` 한 줄이 덮었을 수 있고, 보려는 것은 「무엇을 적었나」가 아니라
「지금 무엇이 도는가」입니다.

⚠️ 그리고 **「못 읽었다」를 「안전하다」로 안 읽습니다.** 처음 판에서 기동 중인 ai 를
못 읽고 「막혀 있습니다 ✓」라고 답했습니다 — 검사가 안전하다고 말하는데 실제로는
아무것도 안 본 상태였어요. 지금은 못 읽으면 실패로 셉니다.

| | 무엇이었나 | 어떻게 막았나 |
|---|---|---|
| 🔴 **SQS** | `SqsMessageListener` 가 `matchIfMissing = true` 라 로컬에서도 켜지고, 큐 이름 기본값이 **운영 큐** `heymoa-outbound` 였습니다. 게다가 **발행 쪽은 리스너를 꺼도 돕니다** — 아웃박스에 행이 생기면 10초마다 재시도만 쌓이고 초대 메일이 영영 안 갑니다 (실제로 재현) | `SPRING_CLOUD_AWS_SQS_ENDPOINT` 를 **MiniStack** 으로. 자격이 진짜여도 운영에 못 갑니다 — 큐 이름을 막는 것보다 강합니다 |
| 🔴 **ai 의 Linear·GitHub 쓰기** | ai 가 `api.linear.app`·`api.github.com` 을 **직접 부릅니다.** 진짜 계정을 연결하면 에이전트가 진짜 이슈를 만들고 **되돌릴 수 없습니다** | `external_tool(writes=True)` 로 표시한 셋을 `EXTERNAL_WRITES_ENABLED` 로 막습니다. **기본이 꺼짐**이라 안 적어도 안전하고, 켜는 곳은 운영 태스크 정의 하나입니다. 읽기는 안 막습니다 — 사람이 보는 화면이 진짜와 같아야 판단을 봅니다 |
| 🔴 **AWS 자격** | `~/.aws` 를 통째로 마운트하고 있었습니다. 그 자격은 S3 만이 아니라 SQS·SES·Secrets Manager 로도 나갑니다 | 마운트를 옵트인으로. 기본은 빈 디렉터리 — `./lab set 1 LAB_AWS_DIR=$HOME/.aws` |
| 🔴 **쿠키** | **포트는 쿠키를 가르지 않습니다.** `localhost:12101` 과 `:12201` 이 같은 호스트라 두 환경을 한 브라우저로 열면 뒤엣것이 앞엣것을 덮었습니다 | 로컬 주소는 이름을 환경마다 (`access_token_env-001`). 공인 주소는 서브도메인이 가르므로 운영과 같은 이름 + host-only (`lab` 의 `apply_origin`) |
| ⚠️ **OTel 메트릭** | 무료 티어가 활성 시리즈 10k 이고 넘으면 **조용히 버려집니다**. `deployment.environment` 를 가르면 시리즈가 환경 수만큼 곱해집니다 | 메트릭은 아예 안 보냅니다. 로그·트레이스만 노브로 |

## 세 저장소에 필요한 수정

**[patches/README.md](patches/README.md) 가 정본입니다.** 일곱 갈래를 한 장부에 모아 뒀고,
한 번에 처리하기로 했습니다(2026-09-16). 여기는 요약만 둡니다 — 두 군데에 적으면 갈립니다.

| | 저장소 | 무엇 | 안 하면 |
|---|---|---|---|
| **A** | web | `allowedDevOrigins` **1줄** | 🔴 HMR 이 안 됩니다 (박스에서 확인) |
| **B** | ai | 바깥 쓰기 가드 | 🔴 **가드가 0인데 `safety` 는 초록**입니다 |
| **C** | web | 같은 출처 + 쿠키 이름 env | SSR 선행 갱신을 랩이 못 밟습니다 |
| **D** | server | `gradle.properties` **1줄** | 재빌드가 몇 분입니다 (박스는 2코어) |
| E · F | server | S3 접두어 · 연동 쿠키 | 급하지 않습니다 |

**A·D 가 각각 한 줄이고 제일 아픕니다.** 운영 동작은 일곱 다 안 바뀝니다.

그리고 server 의 쿠키 도메인은 `auth.cookie.domain` 이 아니라 `auth.access-token.cookie.domain`·
`auth.refresh-token.cookie.domain` **둘로 나뉘어 있습니다.** `compose.yml` 의 `AUTH_COOKIE_DOMAIN`
이 어디에도 안 닿아서, 박스에 올렸으면 쿠키가 `Domain=localhost` 로 남았을 것입니다 — 고쳤습니다.

전수는 [설정 노브 전수](https://claude.ai/code/artifact/309d17f0-a372-4a13-b12a-6b6011302fbb) 에 있습니다.

web 은 `NEXT_PUBLIC_API_BASE_URL` 이 비면 이미 상대 경로와 `location.host` 로 떨어지게
돼 있었습니다. 막던 것은 **SSR** 이었어요 — Node 의 `fetch` 는 절대 URL 만 받습니다.

## 무엇을 왜 그렇게 정했나

[RUNBOOK.md](RUNBOOK.md) — **붙여 넣을 것.** 처음 띄우기 · 박스로 옮기기 · 앞단 · 시크릿 ·
**사고 순서** · 조용히 안 될 때 · 치우기. 판단은 안 적고 명령만 적습니다.

[결정사항.md](결정사항.md) — **백서른세 건.** 항목마다 **[결정 · 왜 · 되돌리는 신호]** 셋이
있고, 딱지 여섯(선다 / 선택 / 범위 밖 / 미구현 / 되돌릴 수 없음 / 뒤집힘)으로 갈립니다.

**「되돌리는 신호」가 핵심입니다.** 「지금은 안 한다」만 적으면 영영 안 하거나 아무 때나
합니다. 무엇이 생기면 다시 보는지를 같이 적습니다.

## 폴더

```
lab                 CLI
compose.yml         한 환경의 정의
platform/           관제 화면 (node 내장 모듈만, 의존 0)
proxy/              앞단 — Caddy + cloudflared. Caddyfile 은 lab 이 씁니다
secrets.env         진짜 키 (gitignore)
secrets.sh          Secrets Manager 에서 dev 것만 받아옵니다
audit.jsonl         누가 무엇을 했나 (gitignore)
envs/env-00N/.env   환경별 포트·노브 (lab 이 만듭니다)
sets/               저장해둔 노브 묶음
fake-pyannote/      진짜가 못 주는 상황을 만드는 가짜 업체
aws-init.sh         MiniStack 에 큐를 만듭니다 (DLQ · maxReceiveCount 3)
fake-soniox/        같은 것, 실시간 전사
patches/            저장소에 얹을 것의 장부 — 상태는 patches/README.md 가 정본
qa/                 박스 안 Playwright 회귀 — qa/AGENTS.md
ui/                 관제 화면 소스 (맥에서 구워 platform/dist/ 로)
창고/                지금 안 쓰는 것 — 조사 12편 · qa-조사 7편 · terraform · 디자인 원본 · 옛 관제 화면
```

`창고/` 는 **지우지 않은 것들**입니다. 참고할 일이 있고 되살릴 수도 있지만,
여기 있으면 「무엇이 도는 파일인가」가 안 보여서 뺐습니다. [창고/README.md](창고/README.md).

## EC2 (박스)

지금은 `t4g.large` 한 대(`i-025c1d73572dd98d1`, 루트 30 GiB, 롤 `heymoa-lab-role` — 2026-09-23 확인)
에서 돕니다. 배스천과 따로입니다. 스크립트는 노트북과 **그대로** 같습니다.

- `t4g.xlarge` (16 GiB / 4 vCPU) — web 을 켠 채로 네 벌. 끄면 large 로 충분합니다
- 앞에 Caddy 하나 → `env-001.realillust.com` ([L-130](결정사항.md#l-130))
- k3s 는 안 씁니다 — 최소 요구가 2 core/2 GB 라 4 GiB 에서는 환경 하나를 통째로 먹습니다

🔴 **web 이 기본으로 뜨면서 칸수가 반이 됐습니다**([L-129](결정사항.md#l-129)).
환경(web 제외)이 정점에서 **1,796 MiB**([L-84](결정사항.md#l-84) 실측)인데 web 상한이
**2,048** 이라 한 벌이 **3,844 MiB** 입니다 — 통 하나가 나머지 여덟을 합친 것보다 큽니다.

| 인스턴스 | vCPU | 환경+web | |
|---|---|---|---|
| `t4g.medium` 4 GiB | 2 | **0벌** | 3,646 MiB 로는 한 벌도 못 섭니다 |
| `t4g.large` 8 GiB | 2 | **2벌** | 두 벌에 **54 MiB** 남습니다 |
| **`t4g.xlarge` 16 GiB** | **4** | **4벌** | 여유 있고 **코어가 둘 더** |

**램보다 코어가 먼저 걸립니다.** nano~large 가 전부 **vCPU 2** 인데 server 하나의
**기동 정점이 3.5 코어**입니다([L-52](결정사항.md#l-52)). 두 벌을 같이 올리면 램이 남아도
기동이 늘어집니다. `--no-web` 으로 web 을 끄면 large 에서 4벌이 그대로 돌아옵니다.

`창고/tf/` 는 그때 씁니다. **`terraform apply` 는 아직 한 번도 안 했습니다.**

## 관제 화면을 고칠 때

화면은 `ui/` 에 있고 **맥에서 구워서** `platform/dist/` 로 떨어집니다
([L-127](결정사항.md#l-127)). 박스에는 정적 파일만 가고 번들러는 안 갑니다.

```
cd ui && npm install && npm run build     # 한 번 굽습니다
cd ui && npm run dev                       # 고치는 동안 (5173, /api 는 7070 으로 넘김)
```

토큰과 컴포넌트는 `heymoa-web` 과 **같은 것**입니다 — 값의 정본은
`heymoa-web/app/globals.css`, 규칙은 `heymoa-web/DESIGN.md` 의 「제품 면(v5)」입니다.
