# heymoa 인프라 — 코드로 읽는 자리

2026-09-14 에 `aws describe/list` 읽기 전용으로 뜬 **실물**을 Terraform 으로 옮긴 것이다.
새 아키텍처가 아니다. 지금 돌고 있는 것을 코드로 읽으려고 만들었다.

> **아직 아무것도 apply 하지 않았다.** 이 저장 폴더는 git 에 안 올라가 있고 state 도 로컬이다.
> 임시로 보는 자리다.

## 어디에 무엇이 있나

| 자리 | 무엇 | 수명 |
|---|---|---|
| `tf/platform/` | VPC · SG · RDS · Valkey · ALB · ECS 클러스터 · ECR · S3 | **영구.** 이미 있는 것을 import 한다 |
| `tf/app/` | dev 앱 스택 (Fargate 넷) | **띄웠다 내린다** |
| `tf/research/` | 외부 API 를 실무에서 어떻게 다루나 (조사) | — |
| `dev/` | 로컬 Docker 전 스택 | **매일 쓰는 자리** |

수명으로 갈랐지 기능으로 가르지 않았다. `terraform destroy` 를 칠 수 있는 곳은 `app/` 뿐이다.

---

## 0. 준비

```bash
brew install terraform    # 이 기계에 아직 없다
aws sso login --profile heymoa
```

## 1. `platform/` — 실물을 코드로 읽는다

```bash
cd tf/platform
terraform init
terraform plan
```

`imports.tf` 가 리소스마다 실물 ID 를 물고 있어서, plan 이 **「새로 만들겠다」가 아니라
「가져와서 대조하겠다」**로 나온다. 첫 plan 에는 diff 가 남는 게 정상이다 — 콘솔에서 손으로
만든 것에는 코드에 안 적은 속성이 늘 있다. **코드를 실물에 맞춰 고친다. 반대로 하지 않는다.**

`No changes.` 가 나오면 코드가 실물과 같다는 뜻이고, 그게 이 레이어의 목표다.

```bash
terraform apply      # ⚠️ 아래를 읽고 나서
```

**apply 가 실제로 만드는 것은 딱 하나, `heymoa-audio-dev` 버킷이다.** 나머지는 전부 import 라
상태 파일만 바뀐다. 그 하나가 필요한 이유는 §4 에 있다.

안전장치:
- prod 데이터가 든 것(`RDS`·`Valkey`·`heymoa-audio`·`ALB`·`VPC`)에 **`prevent_destroy`** 를 걸었다.
- **ECS 서비스와 태스크 정의를 안 가져온다.** `deploy.yml` 이 배포마다 새 리비전을 등록하는데,
  terraform 이 그것을 소유하면 다음 apply 가 **방금 배포한 이미지를 되돌린다.** 소유자는 하나여야 한다.
- IAM 역할·시크릿·ACM 은 `data` 로 읽기만 한다. 이유는 `compute.tf`·`edge.tf` 주석에 있다.

## 2. `app/` — AWS 에 dev 를 띄웠다 내린다

```bash
cd tf/app
terraform init
terraform apply -var-file=dev.tfvars     # 넷이 뜬다
terraform destroy -var-file=dev.tfvars   # 흔적 없이 사라진다
```

**prod 의 데이터 저장소를 안 쓴다.** postgres 와 valkey 를 Fargate 컨테이너로 같이 띄운다.
공유하지 않는 이유가 둘 있고, 둘 다 실제 사고 경로다.

| 왜 공유하면 안 되나 | 무슨 일이 나나 |
|---|---|
| Valkey 축출 정책이 **`noeviction`** | dev 가 키를 채우면 메모리가 찼을 때 **prod 의 쓰기가 에러로 떨어진다.** 조용히 버리는 게 아니라 거절한다 |
| RDS 가 **db.t4g.micro (1 GiB)** | `max_connections` 를 실측 못 했다(붙을 발판이 없었다). prod 가 이미 태스크 넷 × 풀을 쓴다 |

같이 쓰는 것은 VPC · ECS 클러스터 · 서브넷 셋뿐이고, 이 셋은 공유해도 서로를 못 건드린다.
SG 를 새로 만들어서 **dev 태스크가 prod RDS·Valkey 에 닿을 규칙 자체가 없다.**

띄운 뒤 주소 읽기:

```bash
terraform output -raw how_to_reach_it | bash
```

**이 스택에서 안 되는 것 둘**: Google 로그인(가짜 client id 를 넣는다), 화자 분리(S3 를 안 물렸다).
둘 다 로컬 compose 에서 본다.

## 3. `dev/` — 로컬 전 스택 (매일 쓰는 것)

「띄웠다 내렸다」가 목적이라면 AWS 가 아니라 여기다. 초 단위로 서고 사라진다.

```bash
cd dev
cp .env.example .env
docker compose up --build          # 전부
docker compose up postgres valkey  # 붙는 것만 (앱은 호스트에서)
docker compose down -v             # 흔적까지
```

**특정 버전을 그대로 띄우려면 굽지 말고 ECR 에서 당긴다.** gradle·uv 빌드를 통째로 건너뛴다.
이미지가 ARM64 라 Apple Silicon 에서 그대로 돈다.

```bash
aws --profile heymoa ecr get-login-password | docker login --username AWS --password-stdin \
  110080810555.dkr.ecr.ap-northeast-2.amazonaws.com

SERVER_IMAGE=110080810555.dkr.ecr.ap-northeast-2.amazonaws.com/heymoa-server:<sha> \
AI_IMAGE=110080810555.dkr.ecr.ap-northeast-2.amazonaws.com/heymoa-ai:<sha> \
  docker compose up --no-build
```

| 서비스 | 포트 | 비고 |
|---|---|---|
| web | 3000 | `node:22-slim` + 바인드 마운트. macOS 파일 감시가 느리다 — 프론트를 만지는 중이면 호스트에서 `pnpm dev` 가 빠르다 |
| server | 8080 / 8081 | `local` 프로필. 토큰·암호화 키가 전부 `application-local.yml` 의 가짜다 |
| ai | 8000 | `APP_ENV=local`. Secrets Manager 를 안 읽는다 |
| postgres | 5432 | database 둘 (`heymoa`·`heymoa_ai`). prod 가 RDS 하나에 둘인 모양을 그대로 지킨다 |
| valkey | 6379 | 평문. prod 는 TLS+AUTH |
| fake-model | — | `heymoa-ai/infra/fake-model` 을 그대로 쓴다 |
| fake-pyannote | 8200 | §4 |

> `heymoa-ai/infra/compose.pair.yml` 을 **대체하지 않는다.** 그쪽은 server ↔ ai 계약 왕복을
> 좁게 보는 자리고, 여기는 web 까지 붙여 사람이 브라우저로 만지는 자리다.

---

## 4. 로컬에서 안 되는 것 — 화자 분리가 제일 아프다

흐름이 이렇다. **S3 적재 → FLAC 합본 → presigned URL → 업체 제출 → 업체가 webhook 으로 회신.**
로컬에서 깨지는 자리가 정확히 둘이다.

### ① S3 는 진짜여야 한다 — MinIO 가 안 된다

`S3AudioObjectStore` · `S3MergedAudioStore` · `S3MergedAudioSource` 셋 어디에도
**`endpointOverride` 가 없다.** SDK 가 무조건 진짜 AWS 를 본다. MinIO 를 세워도 클라이언트가
그쪽을 못 본다 — 코드를 고치기 전에는 선택지가 아니다.

그래서 **dev 버킷 하나를 둔다.** `platform` 이 `heymoa-audio-dev` 를 만들고, 7일 만료
수명주기를 건다(prod 에 없는 것을 dev 에는 둔다 — 개발 중 녹음이 영원히 쌓일 이유가 없다).
컨테이너는 `~/.aws` 를 읽기 전용으로 물려 **SSO 자격을 그대로 빌린다.** 액세스 키를 안 만든다.

`AUDIO_S3_BUCKET` 이 비면 적재를 안 하고, 적재를 안 하면 합칠 것이 없어 **화자 분리가 통째로 안 돈다.**

### ② webhook 인바운드 — 두 길이 있다

결정적인 사실 하나: **webhook 주소는 인프라에 등록하는 값이 아니라 제출 요청 본문의 필드다**
(`DiarizeApiRequest.webhook`). 그래서 **환경마다 다른 주소를 써도 안 부딪힌다.** 여러 명이
각자 터널을 열어도 서로를 안 밟는다. 이게 보통 제일 아픈 문제인데 heymoa 는 이미 풀려 있다.

**길 A — 가짜 업체 (기본값, 매일 쓰는 것)**

`dev/fake-pyannote/` 가 제출을 받아 몇 초 뒤 **요청에 실려 온 주소로** 서명된 결과를 친다.
컨테이너 네트워크 안이라 인터넷 인바운드가 필요 없다. presigned URL 은 문자열로 흘려보낸다.

값이 아니라 **성질을 흉내 낸다.** 서명은 hex 64자, 타임스탬프는 밀리초 13자리다 — 업체 문서는
base64 와 초라고 적혀 있고 실물은 그게 아니다(`PyannoteWebhookVerifier` 주석). 값만 맞는
가짜를 두면 여기서 통과하고 운영에서 401 이 나는데, **워치독이 결과를 조회로 주워 와서 아무
신호도 안 남는다.**

`.env` 로 새는 경로를 흔든다:

| 노브 | 무엇을 본다 |
|---|---|
| `PYANNOTE_MODE=status_only` | webhook 에 `jobId`·`status` 만 온다. 서버가 `GET /jobs` 로 다시 가져가나 |
| `PYANNOTE_DROP=1` | webhook 을 아예 안 친다. 워치독이 `poll-after` 뒤에 줍나 |
| `PYANNOTE_MODE=failed` | 실패 마감 경로 |
| `PYANNOTE_SKEW=299` | 업체 시계가 앞선 창. 2026-08-19 에 299초를 실측했다 |

검사가 같이 있다. 서명이 **서버의 검증기를 실제로 통과하는지** 본다:

```bash
cd dev/fake-pyannote
uv run --with fastapi --with uvicorn --with httpx python check.py
```

**길 B — 진짜 업체**

dev 버킷의 presigned URL 은 공개 인터넷에서 열린다(버킷은 private 그대로다 — 서명에 든
시간만큼만 그 객체가 열린다). 남는 것은 인바운드 하나뿐이고, 터널로 뚫는다.

```bash
cloudflared tunnel --url http://localhost:8080
# 나온 주소를 .env 에
APP_API_BASE_URL=https://xxxx.trycloudflare.com
```

`webhook-url` 이 `${app.api.base-url}/v1/webhooks/pyannote` 로 조립되므로 이 한 줄이면 된다.
`PYANNOTE_API_KEY` 와 `PYANNOTE_WEBHOOK_SECRET` 은 진짜 것을 넣어야 한다.

### ③ Soniox · OAuth

`SONIOX_API_KEY` 가 비면 연결이 거절된다 — 녹음은 돌지만 전사가 안 붙는다.
Google 로그인은 `.env` 에 진짜 client id/secret 을 넣어야 한다. 둘의 대안은 `research/` 참조.

---

## 5. Cloudflare 를 쓰는 게 별론가 — 아니다. **쓰고 있는데 안 켜 놨다**

실측부터. 문서(`주요-흐름-정리/14-AWS-실측.md`)의 「Cloudflare 프록시」는 **낡았다.**

| | 실측 (2026-09-14) |
|---|---|
| 네임서버 | `kolton.ns.cloudflare.com` · `zita.ns.cloudflare.com` |
| `api.heymoa.app` | ALB 로 **CNAME 직결** — `15.165.251.6`·`3.39.50.137` 이 ALB 것이다. **프록시 꺼짐** |
| `www` · `dev.heymoa.app` | Vercel (`vercel-dns-017.com`) |
| apex `heymoa.app` | Vercel |
| Route53 호스팅 존 | **0개** |

### Route53 으로 옮기면 쉬워지나 — 거의 안 쉬워진다

| 옮겨서 얻는 것 | 실제로 얼마나 |
|---|---|
| ACM 발급·갱신을 terraform 이 끝까지 몬다 | 🟡 **Cloudflare provider 로도 된다.** terraform 때문에 옮길 이유는 없다 |
| apex 에 ALIAS | 🟡 지금 apex 는 Vercel 이고, Cloudflare 도 CNAME flattening 이 있다 |
| 헬스 기반 failover · latency 라우팅 | 🔴 지금 리전이 하나다. 쓸 자리가 없다 |

| 옮겨서 잃는 것 |
|---|
| **Vercel 레코드까지 같이 이사해야 한다.** DNS 를 가르면 `www`·apex·dev 가 다른 곳에 산다 |
| `cloudflared` 터널 — §4 의 길 B 가 이것에 얹혀 있다 |
| 언제든 켤 수 있는 WAF·DDoS·캐시. 켜는 순간 공짜로 생긴다 |
| 호스팅 존 요금이 새로 생긴다 (Cloudflare 무료 플랜은 DNS 가 무료다) |

**→ 옮기지 마라.** 대신 DNS 를 terraform 으로 관리하고 싶으면 `cloudflare` provider 를 쓴다.
그러면 「`dev-api.heymoa.app` 추가」가 코드 한 줄이 된다.

### 진짜 짚을 것은 따로 있다 — 프록시가 꺼져 있다

`api.heymoa.app` 이 ALB 를 그대로 가리키고, ALB SG 는 `0.0.0.0/0:443` 이다. **오리진이
인터넷에 맨몸으로 서 있다.** 프록시를 켜면(orange cloud) Cloudflare 가 앞에 서고, ALB SG 를
Cloudflare 대역으로 좁힐 수 있다 — 이게 진짜 이득이다.

다만 **공짜가 아니다.** 켜기 전에 넷을 확인해야 한다.

| 확인할 것 | 왜 |
|---|---|
| WebSocket (STOMP 실시간 전사) | Cloudflare 가 지원하지만 idle·버퍼링 동작이 ALB 와 다르다 |
| SSE | 프록시 버퍼링에 걸리면 스트림이 뭉쳐서 온다 |
| pyannote webhook | 봇 차단·챌린지에 걸리면 **정상 webhook 이 전부 막힌다.** 그 경로만 예외를 파야 한다 |
| 클라이언트 IP | 오리진에 오는 IP 가 Cloudflare 것이 된다. `X-Forwarded-For` 처리를 확인 |

📌 지금 당장 할 일은 아니다. **「Cloudflare 를 쓸까 말까」가 아니라 「켠 채로 이 넷을 견디나」가
질문이고, 그건 재는 일이다.**

---

## 6. Vercel preview 를 어떻게 엮나 — 도메인이 아니라 **쿠키가 먼저 막는다**

preview 주소는 배포마다 바뀐다(`<project>-<hash>-<team>.vercel.app`). 그 주소는 `heymoa.app`
과 **다른 사이트(site)** 라서 셋이 동시에 깨진다.

| 깨지는 것 | 왜 |
|---|---|
| 🔴 **인증 쿠키** | `access_token`·`refresh_token` 이 `SameSite=Lax`+`Secure`+host-only 다. cross-site XHR 에 **안 실린다.** 로그인이 통째로 안 된다 |
| 🔴 **CORS** | `auth.cors.allowed-origins` 가 `app.web.base-url` 하나다. preview 오리진이 안 걸린다 |
| 🟡 **OAuth 복귀** | 콜백은 API 호스트로 고정인데, 성공 후 돌아갈 곳(`app.web.base-url`)이 값 하나다 |

프록시로 우회할 수도 없다. 브라우저가 API 를 **직접** 부르고(`NEXT_PUBLIC_API_BASE_URL` 이
번들에 구워진다), WebSocket·SSE 도 같은 호스트로 직접 나간다.

**`dev.heymoa.app` 이 지금 되는 이유**가 여기서 보인다. Vercel 에 있지만 주소가 `heymoa.app`
아래라 `api.heymoa.app` 과 **같은 사이트**고, 그래서 Lax 쿠키가 실린다. 즉 **preview 를
`*.heymoa.app` 아래로 끌어오면 셋이 한꺼번에 풀린다.**

한 가지는 이미 유리하다 — `AuthProperties.cors.allowedOrigins` 가 **이미 `List<String>`** 이라
오리진을 늘리는 것은 **설정만으로 된다.** 코드를 안 고쳐도 된다. (와일드카드 패턴을 쓰려면
`allowedOriginPatterns` 로 바꿔야 하고, 그건 코드다.)

### 그러면 Next.js 를 dev 박스에 띄울까 — **아니다. Vercel 에 둔다**

이유 셋이고, 셋째가 결정적이다.

| | |
|---|---|
| ① 런타임이 다르다 | web 의 **운영 런타임이 Vercel** 이다. 박스에서 `next dev` 를 돌리면 미들웨어(`proxy.ts`)·라우팅·이미지 최적화가 다르게 돈다 |
| ② 이미 공짜로 된다 | 브랜치 도메인이 자동이고, 배포마다 URL 이 영구히 남는다 |
| ③ 🔴 **dev 가 운영보다 쉬워진다** | 박스에서 프론트와 API 를 **같은 호스트**로 주면 same-origin 이 된다. 운영은 `heymoa.app` ↔ `api.heymoa.app` 으로 **cross-origin** 이다 |

③ 이 함정이다. same-origin 에서는 쿠키·CORS·SameSite 가 **전부 저절로 통과한다.**
그래서 초록이 나오고, 그 층의 버그는 **운영에서 처음 터진다.** 위 표가 보여주듯 그 층은
지금 얇다 — dev 에서 그걸 숨기면 안 된다.

🟢 **로컬 compose 에는 web 을 둔다.** `localhost:3000` ↔ `localhost:8080` 은 포트가 달라
**cross-origin 이 운영과 같은 모양으로 유지된다.** 그래서 `--profile web` 로 켤 수 있게 뒀다.

구체적인 방법·요금제·대안 비교는 `research/05-Vercel-preview-도메인.md` 에 있다.

---

---

## 7. bastion 한 대에서 다 한다 — **된다. 조건 하나.**

| | 값 (2026-09-14) |
|---|---|
| 인스턴스 | `i-0bcdbac952b20e944` · **t4g.nano 512 MiB** · AL2023 arm64 · **키 페어 없음**(SSM 전용) |
| 디스크 | 8 GiB gp3 |
| IMDS | v2 강제 · **hop limit 2** (컨테이너에서 인스턴스 역할이 쓰인다) |
| 역할 | `heymoa-bastion-ssm-role` — **`AmazonSSMManagedInstanceCore` 하나뿐, 인라인 0개** |
| 보안그룹 | `heymoa-ecs-task-sg` — **인바운드에 CIDR 규칙 0개** |

### 위험은 무엇이고, 왜 지금은 위험이 아닌가

컨테이너는 호스트 ENI 로 나가므로 **호스트의 SG 를 그대로 물려받는다.** 즉 이 박스 위
컨테이너는 prod RDS(5432)·Valkey(6379)에 **네트워크로 닿는다.** 이것만 보면 나쁘다.

그런데 그게 실제 사고가 되려면 둘이 더 필요하고, **둘 다 지금 없다.**

| 필요한 것 | 지금 상태 |
|---|---|
| RDS 비밀번호 | 🟢 **못 얻는다.** 역할에 Secrets Manager 권한이 없다 |
| 들어올 문 | 🟢 **없다.** SG 인바운드가 전부 SG 참조다. 공인 IP 가 있어도 열린 포트가 0개다 |

### 🔴 그래서 지켜야 할 선은 하나다

> **SG 에 `0.0.0.0/0` 인바운드를 추가하지 않는다.**

컨트롤 플레인 UI 든 dev API 든, 포트를 여는 순간 둘째 방어가 무너지고 **「인터넷에서 닿는
박스가 prod DB 에 닿는다」**가 된다. 대신 둘로 푼다.

- **화면**: `dev/box.sh forward 9000` — SSM 포트 포워딩. `localhost:9000` 으로 열리고
  공인 IP 에는 아무것도 안 뜬다.
- **dev API 를 밖에 내야 하면**: 박스에 포트를 여는 게 아니라 **ALB 리스너 규칙**으로 낸다.
  그 길은 이미 뚫려 있다 — `heymoa-ecs-task-sg` 가 **ALB SG 에서 8080 을 이미 받는다.**
  박스 IP 를 dev 타깃 그룹에 넣으면 SG 를 한 줄도 안 고치고 된다. (선행조건: `dev-api`
  인증서)

### 권한은 「안 붙여서 안 되는 것」이 아니라 「쓴 규칙」으로

지금 박스가 prod 시크릿을 못 읽는 이유는 **정책을 안 붙여서**인데, 그건 사고로 깨진다.
`bastion.tf` 의 `heymoa-bastion-dev-stack` 인라인 정책이 필요한 것만 준다.

| 준다 | 안 준다 |
|---|---|
| ECR pull (두 저장소) | 🔴 `heymoa/server/prod` · `heymoa/ai/prod` |
| `heymoa/server/dev` · `heymoa/ai/dev` | 🔴 `heymoa-audio` (운영 녹음) |
| `heymoa-audio-dev` | 🔴 RDS 관리 비밀 (`rds!db-...`) |

### 스펙

**512 MiB 로는 못 띄운다.** 구 t4g.small 에서 **JVM 힙만 460 MB** 를 실측했다.

| | 메모리 | 판정 |
|---|---|---|
| t4g.nano | 512 MiB | 지금. 발판 전용 |
| t4g.medium | 4 GiB | 빠듯하다. web 을 빼고 server+ai+postgres+valkey 만 |
| t4g.large | 8 GiB | 여유 |

⚠️ **ai 와 web 의 실사용 메모리는 안 쟀다.** server 만 실측값(약 800 MB)이 있다.
디스크도 8 → 30 GiB 는 필요하다 — 이미지 몇 장이면 8 GiB 가 찬다.
`bastion.tf` 의 `bastion_instance_type` · `bastion_root_volume_size` 를 바꾸면 된다.
**인스턴스 타입을 바꾸면 terraform 이 박스를 멈췄다 켠다** — 그 동안 RDS 발판도 같이 끊긴다.

박스에서 **빌드하지 않는다.** 버스터블 2 vCPU 에서 gradle 빌드는 크레딧과 디스크를 같이
먹는다. `box.sh up <sha>` 가 ECR 에서 당긴다 — GitHub Actions 가 이미 구워 둔 그 이미지다.

### 쓰는 법

박스는 **발판이면서 플랫폼**이다. SSM 하나로 둘 다 한다 — 발판은 `forward`·`shell`,
플랫폼은 나머지.

```bash
cd dev
./box.sh bootstrap                       # docker 설치 + 파일시스템 확장. 한 번만

# ① 특정 버전                ② 조합                    ③ 설정 변경
./box.sh up dev                          # 둘 다 dev 머리
./box.sh up 412 dev                      # server=PR #412, ai=dev
./box.sh set PYANNOTE_MODE=status_only LOG_LEVEL=DEBUG   # 이미지 그대로, 설정만
./box.sh save pro-47                     # 지금 조합+설정을 파일로 굳힌다
./box.sh up @pro-47                      # 3주 뒤에 그대로 되살린다

./box.sh current                         # 뭐가 떠 있나 (SHA + 커밋 제목)
./box.sh config                          # 뭐가 덮여 있나
./box.sh forward 8080                    # localhost:8080. 공인 IP 노출 0
./box.sh logs server / down / shell
```

**셋이 한 물건이다.** `save` 가 버전과 설정을 같이 굳히고 `up @세트` 가 같이 되살린다 —
「어떤 이미지였나」만 남기면 `LIVE_CONTEXT_ENABLED` 하나 때문에 못 재현한다.

⚠️ **덮을 수 있는 키와 없는 키가 갈린다.** compose 의 `environment:` 에 값이 박혀 있으면
`env_file` 이 못 덮는다. 그래서 자주 흔드는 노브(`LOG_LEVEL`·`LIVE_CONTEXT_ENABLED`·
`SPRING_PROFILES_ACTIVE`·`PYANNOTE_*`)는 `${...}` 로 뽑아 뒀다. 새 노브를 흔들고 싶으면
`compose.yml` 에서 그 키를 `${KEY:-기본값}` 으로 바꾸는 게 먼저다.

`compose.yml` 은 **로컬 것이 정본이다.** `box.sh` 가 그 파일을 올린다 — 박스에 사본을
손으로 두지 않는다. 박스에서는 `web` 프로파일이 안 켜져서 프론트가 안 뜬다(아래 §6 이유).

### 버전 세트 — **빅테크에서 가져올 것은 기법이 아니라 개념이다**

플랫폼 팀이 하는 그 일은 **「조합을 고정해서 띄운다」**다. 그런데 빅테크의 *구현*은
생각과 다르다 — **조합마다 전 스택을 띄우지 않는다.** 서비스가 수백~수천이라 못 한다.

| | 빅테크의 실제 모양 | heymoa |
|---|---|---|
| 무엇을 띄우나 | **공용 baseline 하나**를 상시 두고, **바꾼 서비스만** 덮는다 | **전부 띄운다.** 서비스가 둘이라 그게 더 싸다 |
| 어느 판을 타나 | **요청 헤더로 라우팅**한다 (Uber SLATE · Lyft staging override) | 필요 없다. 스택이 통째로 하나다 |
| 「환경」의 정체 | 박스가 아니라 **라우팅 규칙 + 오버레이 목록** | 박스 하나 + **버전 세트 파일** |

오버레이 라우팅은 **수백 개를 못 띄워서 생긴 우회로**다. 둘짜리에 그걸 얹으면 배선만 는다.
가져올 것은 그 기법이 아니라 **「조합이 일급 물건이고, 파일로 남고, 되살아난다」**는 개념이다.

```bash
./box.sh up dev              # 둘 다 dev 브랜치 머리
./box.sh up 412 dev          # server 는 PR #412, ai 는 dev
./box.sh up 412 128d0f4...   # 섞는다
./box.sh save pro-47         # 지금 조합을 dev/versions/pro-47.env 로 굳힌다
./box.sh up @pro-47          # 3주 뒤에 그대로 되살린다
./box.sh current             # 지금 뭐가 떠 있나 — SHA 와 커밋 제목까지
```

**ref 은 셋 다 받는다** — 브랜치 이름 · PR 번호 · 40자 SHA. `gh` 로 SHA 를 풀고,
**ECR 에 그 태그가 실제로 있는지까지 확인한 다음** 띄운다. 없는 이미지로 올리면
`CannotPullContainerError` 로 죽고 그때야 알게 되기 때문이다.

> 이게 왜 필요한지 보여주는 실물: 2026-09-14 현재 `heymoa-ai` 의 dev 머리(`128d0f4`)가
> **운영(`f4ab8e8`)보다 앞서 있다.** 「dev 브랜치」는 조합이 아니다 — 두 저장소의 머리가
> 따로 움직인다. 세트로 굳혀야 같은 것을 두 번 볼 수 있다.

세트 파일에는 `WEB_URL` 칸이 있다. **Vercel 의 배포 URL 은 배포마다 고유하고 영구적이라,
그것이 곧 web 의 SHA 다.** 셋을 같이 적으면 조합이 완성된다.

### dev 를 밖에 낼 때 — ECS Express Mode 를 먼저 본다

> 2026-09-14 직접 확인: `aws ecs describe-express-gateway-service` 를 서울 리전에 던져
> `ResourceNotFoundException` 을 받았다. **API 가 서비스되고 우리 권한으로 부를 수 있다.**

`create-express-gateway-service` 가 받는 것: `--primary-container` · `--cpu` · `--memory` ·
`--health-check-path` · `--scaling-target` · `--infrastructure-role-arn`.
**컨테이너 하나에 HTTPS URL 을 붙여 주는 물건**이다 — ALB 규칙도 인증서도 DNS 도 안 만든다.

**무엇을 대체하고 무엇을 대체하지 않나**를 헷갈리면 안 된다.

| | |
|---|---|
| ✅ 대체한다 | 「dev server 를 TLS 로 어떻게 노출하나」 — `tf/app` 이 공인 IP 로 때우고 있는 자리, §6 의 `dev-api` 인증서 선행조건 |
| ❌ 대체 안 한다 | **`box.sh` 도 `tf/app` 도 아니다.** dev 는 서비스 넷이 Service Connect 로 얽힌 것이고, Express 는 「컨테이너 하나 → 공개 엔드포인트」다 |

⚠️ **공개 URL 이라는 뜻은 인증이 필요하다는 뜻이다.** §9 의 `POST /internal/v1/qa/session` 이
여기서도 같은 문제로 돌아온다 — 문을 만들 거면 3중 방어를 같이 만든다.

📌 **AWS Copilot(2026-06 아카이브)과 App Runner(신규 차단·서울 없음)를 쓰는 글은 전부
낡았다.** 검색으로 나오는 「ECS 프리뷰 환경」 AWS 공식 글이 그 죽은 Copilot 위에 있다.

### 국내 사례가 이 설계에 매긴 점수

`research/06` 이 당근·토스·쿠팡·뱅크샐러드·레몬베이스를 훑었다. 셋은 우리가 맞고 하나는 숙제다.

| | |
|---|---|
| 🟢 **박스 하나 + 버전 세트** | 국내 대기업도 **고정 환경 2~4개**다. 「PR 마다 환경」을 한 대기업 사례는 **못 찾았다.** 우리가 만든 건 PR 마다가 아니라 고정 한 대를 원하는 조합으로 다시 채우는 것이라 그 모양에 가깝다 |
| 🟢 **DB 를 스택 안에 같이 띄운 것** | **국내 공개 자료에서 DB 환경 분리를 푼 곳이 없다.** 프리뷰 환경을 실제로 한 레몬베이스조차 "여전히 한정된 개수의 DB 를 공유"로 남겼다. postgres·valkey 를 컨테이너로 같이 띄운 것이 그 자리를 지나간다 |
| 🟢 **fake-pyannote 가 성질을 흉내 내는 것** | 토스 신용대출의 목이 **비동기 콜백 스케줄러와 응답 지연까지** 흉내 낸다. 쿠팡은 의존이 열을 넘으면 개별 스텁이 안 맞는다며 전담 게이트웨이로 간다. **이것만이 규모와 무관하게 옳다** |
| 🟡 **숙제 — 피처 플래그** | 뱅크샐러드는 **브랜치를 줄였고**, 당근페이는 **QA 환경 없이 피처 플래그**로 갔다. 국내 실무의 주된 답은 「환경을 하나 더」가 아니라 **「플래그로 갈라 한 환경에서」**다 |

`box.sh set` 이 그 숙제의 절반이다 — 설정을 바꿔 다시 본다. 다만 **재시작이 필요하다.**
런타임에 켜고 끄는 진짜 플래그는 아니다. 환경을 더 만들고 싶어질 때마다 **「플래그로 되나」를
먼저 묻는 편이 싸다** — 그게 국내 사례가 일관되게 말하는 것이다.

### 남는 트레이드오프 하나

dev 스택이 박스를 OOM 으로 넘어뜨리면 **RDS 발판도 같은 순간에 잃는다.** 발판이 제일
필요한 때가 보통 뭔가 잘못됐을 때라, 이건 보안이 아니라 **가용성** 문제다.
박스를 가르면 사라지지만 관리 대상이 하나 는다 — 작은 팀에서는 감수할 만하다.

### 「무엇이 떠 있나 보고, 띄우고, 설정을 바꾸는 화면」 — 쿠버네티스가 그걸 주지 않는다

그 물건에는 이름이 있다. **Internal Developer Platform.** 그리고 쿠버네티스는 **실행기**지
그 화면이 아니다 — 화면은 그 위에 따로 얹는다.

| 원하는 것 | 쿠버네티스 세계에서 그 일을 하는 것 |
|---|---|
| 무엇이 떠 있나 | **Argo CD** (GitOps. 그 UI 가 바로 그 화면이다) |
| 무엇을 띄울까 | **Backstage** (서비스 카탈로그 + 템플릿) |
| 클라우드 자원까지 | **Crossplane** |
| PR 마다 환경 | **vcluster** · Argo CD ApplicationSet |

**쿠버네티스 없이 같은 화면을 주는 것들이 따로 있다** — Coolify · Dokploy · CapRover ·
Portainer. 전부 Docker/Compose 기반이라 **지금 `dev/compose.yml` 을 거의 그대로 올린다.**

질문은 「쿠버네티스냐」가 아니라 **「화면이 필요한가」**다. 그리고 조사는 **아직 아니다**
쪽으로 나왔다.

- 쿠버네티스 문서가 스스로 적는다 — "provides the **building blocks** … **does not deploy
  source code**". CNCF 의 capability 표에서도 쿠버네티스는 「Web portals」가 아니라 「APIs」 칸이다.
- **EKS 는 컨트롤 플레인만 클러스터당 월 약 $73** 이다(워커 0대여도). 지금 총액 대비 +40%.
  ECS 는 컨트롤 플레인 요금이 0이다.
- 🔴 **DORA 2024**: 플랫폼은 **+8% 체감 생산성**을 **−8% throughput · −14% change stability**
  로 산다. Spotify 의 head of engineering 자신이 **Backstage 외부 도입률 10%, 대부분 PoC 에서
  멈춘다**고 말했다.

→ **지금은 CLI 한 줄(`box.sh`)이 답이다.** 화면은 **내가 아닌 사람이 스스로 띄워야 할 때**
만든다. 도구 비교는 `research/07`, 국내 기업 사례는 `research/06`(조사 중).

---

## 8. Grafana Cloud — 스택을 가르지 말고 **라벨을 가른다**

실측: 스택 **하나**(`heymoa`). prom · loki · tempo · pyroscope + Synthetic Monitoring.

운영 태스크가 이미 이렇게 보내고 있다.

```
OTEL_RESOURCE_ATTRIBUTES=service.namespace=heymoa,deployment.environment=production,...
```

🟢 **환경을 가르는 자리가 이미 있다.** 스택을 새로 살 필요가 없다 —
dev 는 `deployment.environment=dev` 로 보내고 대시보드·알림에서 거른다. 이게 표준이다.

다만 셋을 알고 한다.

| | |
|---|---|
| 쿼터 | dev 텔레메트리가 **prod 인제스트 예산을 먹는다** |
| 알림 | 🔴 알림 규칙에 environment 필터가 없으면 **dev 가 prod 알림을 울린다.** 지금 알람이 0개라 당장은 무해하지만, 만들 때 처음부터 넣어야 한다 |
| Langfuse | ai 의 `LANGFUSE_ENVIRONMENT` 도 같이 갈라야 한다. OTel 만 갈라 두면 트레이스는 갈리고 LLM 기록은 섞인다 |

**로컬은 아예 안 보낸다.** 지금 `OTEL_SDK_DISABLED=true` 로 껐다 — 수집기가 없는데 켜 두면
재시도 경고가 초당 여러 줄이라 실제 로그를 덮는다. 계측이 진짜로 나가는지 로컬에서 보고
싶으면 **`grafana/otel-lgtm` 컨테이너 하나**를 compose 에 더한다. Grafana·Loki·Tempo·
Prometheus 가 한 이미지에 들었고 클라우드 쿼터를 안 쓴다.

---

## 9. QA 에이전트를 여기서 돌릴 수 있나 — **이 스택이 그 L7 이다**

`잡통/qa-agent 구현 계획/08-사다리.md` 가 이렇게 적어 뒀다.

> 지금 우리는 최대 `L6 × S0` 에 있다. 목표는 `L7 × S3` 다.
> **L7** = 브라우저 + 프로세스 넷 진짜 + 외부 대역.
> **`compose.pair.yml` 에 realtime · web 을 더하면 L7 이다. 새로 만드는 게 아니라 더하는 일이다.**

`dev/compose.yml` 이 정확히 그 더하기다 — web 을 붙였고, 대역을 `fake-model` +
`fake-pyannote` 로 채웠고, S3 는 계획서가 적어 둔 moto 대신 **진짜 dev 버킷**을 물렸다
(moto 보다 참이다 — presign 이 진짜로 만들어진다).

**남은 구멍은 인프라가 아니라 코드 하나다.** 같은 문서의 의존 격자에서 L7 줄에 🔴 인 칸:

| | L6 프론트 단독 | L7 전체 대역 |
|---|---|---|
| 로그인 | MSW 가 목 왕복 화면을 그린다 | 🔴 **없다.** `POST /internal/v1/qa/session` 이 필요하다 |

L0~L5 는 JVM 안에서 토큰을 직접 발급해 지나가고, L6 은 목이 화면을 그린다. 그런데
**브라우저로 진짜 서버를 치는 L7 에는 로그인할 길이 없다.** `heymoa-web/e2e/` 에 Playwright
스펙이 일곱 개 이미 있으니, **그 문 하나가 뚫리면 에이전트가 바로 이 스택 위에서 산다.**

---

## 10. 안 한 것

| 안 한 것 | 언제 하나 |
|---|---|
| S3 백엔드 + state 잠금 | 혼자 보는 동안은 로컬로 충분하다. 둘이 되면 그때 |
| `tf/` 를 git 저장소로 | 「임시로 본다」가 끝나고 남기기로 정하면 |
| Cloudflare provider 로 DNS 관리 | `dev-api.heymoa.app` 같은 게 실제로 필요해지면 |
| CloudWatch 알람 · 오토스케일링 | 📌 일부러 뺐다. 지표는 Grafana 에 있다 |
| `stopTimeout 30 < dereg 60` 수정 | 실물이 그래서 그대로 적었다. 고치는 것은 별도 판단이다 |
