# 절차

읽을 것이 아니라 **붙여 넣을 것**입니다. 판단은 [결정사항.md](결정사항.md) 에 있습니다 —
여기는 「그래서 뭘 치나」만 적습니다.

필요해지는 순간에는 쓸 시간이 없어서 미리 적습니다([L-37](결정사항.md#l-37)).

| | 언제 | 어디 |
|---|---|---|
| A | 노트북에서 처음 띄울 때 | [↓](#a-노트북에서-처음) |
| B | 박스(EC2)로 옮길 때 | [↓](#b-박스로-옮긴다) |
| C | 공개 주소가 필요할 때 | [↓](#c-공개-주소를-붙인다) |
| D | 진짜 키가 필요할 때 | [↓](#d-진짜-키를-넣는다) |
| E | **랩이 운영을 건드린 것 같을 때** | [↓](#e-사고-났을-때) |
| F | 「분명 됐는데 안 된다」 | [↓](#f-조용히-안-될-때) |
| G | 끝났을 때 | [↓](#g-치운다) |
| H | **도메인을 바꿀 때** | [↓](#h-도메인을-바꾼다) |

---

## A. 노트북에서 처음

```bash
cd heymoa-lab && ./lab up 1
```

첫 빌드는 몇 분 걸립니다. 뜨고 나면 **반드시 둘을 봅니다.**

```bash
./lab safety 1     # 안전장치 열하나가 닫혀 있나 — 돌고 있는 컨테이너에 직접 묻습니다
qa/run.sh 1 smoke                  # 이 버전 조합이 맞물리나 — 회의 하나를 끝까지 (공개 주소 필요, qa/AGENTS.md)
```

⚠️ **여러 벌은 한 번에 하나씩 띄웁니다.** 서버 하나 기동이 정점에서 **3.5 코어**를 쓰는데
박스는 2 vCPU 입니다(t4g 는 large 까지 전부 2). 같이 띄우면 서로 굶다가
`start_period: 180s` 를 넘길 수 있습니다. **떠 있는 것은 괜찮습니다** — 유휴는 환경당 0.1 코어입니다.

`qa/run.sh` 가 빨가면 `qa/runs/<ID>/report.md` 부터 봅니다. 랩의 고장인지
**두 저장소 버전이 어긋났다는 보고**인지 거기서 갈립니다. (lab 의 옛 smoke 명령은 없어졌습니다.)

특정 버전 조합을 보려면:

```bash
./lab up 2 server=#210 ai=dev     # PR 번호 · 브랜치 · 40자 SHA · local(작업 트리)
```

ref 를 주면 SHA 로 고정하고 ECR 이미지를 씁니다 — 고정 안 된 것만 굽습니다.
**박스는 server·ai 저장소를 fetch 못 합니다** — 브랜치 이름은 멈추고, 40자 SHA 로 주면 됩니다.
**「없는 SHA」 오류는 「그 커밋은 CI 가 안 통과했다」와 같은 말입니다** — 초록인 커밋만 굽습니다.

---

## B. 박스로 옮긴다

### B-1. 박스 쪽, 한 번만

| | 값 | 왜 |
|---|---|---|
| 인스턴스 | `t4g.large` (2 vCPU / 8 GiB) | 환경 두 벌 + web. [L-31](결정사항.md#l-31) |
| 켜는 방식 | **쓸 때만** | 상시 $60.6/월 → 하루 4h 면 $7.3. [L-20](결정사항.md#l-20) |
| 도커 | compose v2 포함 | `--env-file` 을 두 번 받아야 합니다([L-42](결정사항.md#l-42)) |
| **디스크** | **20 GiB 이상** | 아래 |

### 디스크 — 문서에 없던 값입니다 (2026-09-15 실측)

램만 적어 뒀는데, **디스크가 모자라면 램은 볼 것도 없습니다.**

| | |
|---|---|
| 이미지 (레이어 공유 감안) | **≈2.6 GB** — 환경을 늘려도 **안 늘어납니다** |
| 볼륨 · postgres | 78 MB (환경마다) |
| 볼륨 · `node_modules` | **659 MB (환경마다)** — `--web` 일 때만 |
| 빌드 캐시 | 작업 트리를 구우면 gradle·uv 가 **GB 단위**로 씁니다 |

**기본 8 GiB 루트로는 빠듯합니다.** ref 로 띄워 ECR 이미지만 쓰면(빌드 없음) 8 GiB 로도
되지만, 작업 트리를 굽는 순간 캐시가 넘칩니다. **20 GiB 를 권합니다.**

```bash
docker system df          # 지금 얼마나 쓰나
docker builder prune -f   # 빌드 캐시만 비웁니다 (이미지는 남습니다)
```

박스는 배스천과 따로입니다: `i-025c1d73572dd98d1`, 롤 `heymoa-lab-role` (2026-09-23 확인).

⚠️ **다음은 돌고 있는 EC2 를 바꿉니다. 승인받고 치세요.** 재기동은 없습니다.
2026-09-23 에 본 값은 **hop 2** 였습니다 — 아직 안 한 것입니다.

🔴 **지금 바로 내리면 랩이 깨집니다 (2026-09-23 확인).** env 의 server 가 `AUDIO_S3_BUCKET=heymoa-lab-audio`
(진짜 S3)에 녹음·합본을 올리는데, 그 자격을 **IMDS(hop 2)로 받고 있습니다** — `LAB_AWS_DIR` 을 안 매답니다.
hop 1 이면 녹음 저장과 화자 분리가 실패합니다. 내리기 전에 server 에 버킷 한정 자격을 따로 주는 길
(예: 박스 호스트가 받은 임시 자격을 `LAB_AWS_DIR` 로 매다는 것)을 먼저 만드세요.

```bash
# ① 컨테이너를 IMDS 에서 끊는다 (hop 2 → 1)
aws ec2 modify-instance-metadata-options --profile heymoa --region ap-northeast-2 \
  --instance-id i-025c1d73572dd98d1 --http-put-response-hop-limit 1 --http-tokens required
```

② dev 시크릿 읽기는 **이미 있습니다** — `heymoa-lab-role` 의 `heymoa-lab-minimal` 이
`secret:heymoa/*/dev*` 만 엽니다(2026-09-23 확인). prod 는 넣지 않습니다.

### B-2. 노브 다섯

```bash
export LAB_RESTART=unless-stopped      # 박스는 오래 떠 있습니다. 크래시면 다시 뜹니다
export LAB_COOKIE_DOMAIN=              # ← 비웁니다. 형제 서브도메인에 새는 것을 막습니다
export LAB_COOKIE_SECURE=true          # https 로 열리니까
export LAB_DOMAIN=realillust.com       # 앞단이 쓰는 이름. **환경 주소는 여기서 나옵니다**
export LAB_INSTANCE_ID=i-025c1d73572dd98d1   # safety 가 IMDS hop 을 볼 수 있게
```

⚠️ **`LAB_ORIGIN` 을 손으로 내보내지 마세요.** 예전 절차에 그렇게 적혀 있었는데,
그러면 **모든 환경의 web 이 같은 서버**를 봅니다 — env-002 를 열면 env-001 의 데이터가
나옵니다, 오류 없이. 이제 `LAB_DOMAIN` 에서 **슬롯마다** 만듭니다([L-94](결정사항.md#l-94)).

`LAB_COOKIE_DOMAIN` 을 **비우는 것**이 핵심입니다. 값을 넣으면 형제 환경이 서로의
쿠키를 봅니다 — 포트는 쿠키를 가르지 않고 **서브도메인도 같은 사이트**입니다([L-36](결정사항.md#l-36)).

### B-3. 옮긴 뒤 바로 확인

```bash
./lab safety 1     # IMDS hop 항목이 이제 skip 이 아니라 ✓ 여야 합니다
qa/run.sh 1 smoke
```

### 잊기 쉬운 것 넷

1. **OAuth 리디렉션 재등록** — 와일드카드가 안 됩니다. 환경 수만큼 미리 넣습니다([L-11](결정사항.md#l-11))
2. **dev 시크릿이 아직 없습니다** — D 로
3. **첫 기동이 깁니다** — `start_period: 180s`. 3분 전에는 unhealthy 가 정상입니다
4. **노트북 랩을 먼저 내립니다** — Testcontainers 와 도커를 놓고 싸웁니다([L-33](결정사항.md#l-33))

---

## C. 공개 주소를 붙인다

Cloudflare 터널입니다 — 박스에 80·443 을 안 엽니다([L-09](결정사항.md#l-09)).

```bash
export CF_TUNNEL_TOKEN=...                      # Cloudflare 대시보드에서
LAB_DOMAIN=realillust.com ./lab proxy up
LAB_DOMAIN=realillust.com ./lab proxy sync      # 환경을 띄우고 내릴 때마다
./lab proxy show                                # 지금 어떤 호스트가 붙어 있나
```

로컬에서 먼저 확인:

```bash
curl -H 'Host: env-001.realillust.com' http://127.0.0.1:8088/
```

⚠️ `proxy sync` 를 안 하면 **새 환경이 앞단에 없습니다.** 주소는 나오는데 404 가 납니다.
`sync` 는 Caddy 를 **각 환경 네트워크에 붙이는 일**도 합니다 — 그래서 호스트 포트를
안 내놔도 닿습니다([L-97](결정사항.md#l-97)).

안쪽 다섯(postgres·valkey·가짜 셋)은 **밖에 안 내놓습니다.** 내놓으면 옆 환경이
닿습니다([L-96](결정사항.md#l-96)). psql 이 필요하면:

```bash
./lab sh 1 postgres                       # 들어가서 봅니다
LAB_EXPOSE_INTERNAL=1 ./lab up 1          # 정 필요할 때만 엽니다
```

### 관제 화면을 밖에서 열려면

**앞단에 Cloudflare Access 를 먼저 겁니다.** 관제는 버튼 하나로 남의 환경을 내립니다.

```bash
export LAB_BIND=0.0.0.0    # 루프백을 벗어나면 **모든 요청에 신원을 요구합니다**
```

신원이 없으면 **403 만 나옵니다** — 화면도 안 줍니다([L-85](결정사항.md#l-85)).
`Cf-Access-Authenticated-User-Email` 이 그대로 `audit.jsonl` 의 `actor` 가 됩니다.

⚠️ **환경(`env-*`)에는 아직 걸지 마세요.** OAuth 콜백이 로그인 화면으로 튕깁니다 —
업체는 쿠키가 없습니다. 관제(`lab.realillust.com`)만 먼저 겁니다.

Vercel preview 를 우리 도메인 아래로 끌어오는 건 **아직 안 했습니다** —
`*.preview` 를 NS 위임해야 합니다([L-12](결정사항.md#l-12)).

---

## D. 진짜 키를 넣는다

**기본이 진짜 업체라(2026-09-17) 키가 있어야 돕니다.** 키 없이 볼 거면
`./lab up N --fake pyannote,soniox,llm` 로 가짜를 지목합니다.

```bash
./secrets.sh          # Secrets Manager → secrets.env  (기본 heymoa/*/dev)
./lab restart 1       # env_file 은 재기동해야 반영됩니다
./lab safety 1        # ⑩ 「secrets.env 의 값이 안까지 닿았다」가 ✓ 인지
./secrets.sh clean    # 다 봤으면 지웁니다
```

🔴 **운영 시크릿은 일부러 못 받습니다.** 받을 수 있게 만들면 언젠가 받습니다.

⚠️ 랩용 시크릿이 없으면 `secrets.sh` 가 만드는 법을 알려주고 멈춥니다.
**운영 것을 복사하지 마세요** — 랩이 운영 키를 들면 막아 둔 나머지가 의미가 없어집니다.

---

## E. 사고 났을 때

**순서가 중요합니다. ①을 먼저 합니다 — 진단보다 먼저.**

```bash
# ① 멈춘다
./lab down all
```

원인을 찾는 동안에도 아웃박스는 10초마다, 워치독은 1분마다 돕니다.
**열려 있으면 그동안 계속 나갑니다.**

```bash
./lab safety 1     # ② 어디가 열렸나
./lab audit        # ③ 누가 언제 무엇을 (실패한 것에 표시가 붙습니다)
```

`audit.jsonl` 은 2 MiB 에서 한 세대 회전합니다(`audit.jsonl.1`). **더 오래된 건 없습니다** —
랩 기록은 영구 보관이 아니라 「방금 누가 뭘 내렸나」를 보는 것이 목적입니다.
`./lab audit` 은 두 세대를 이어서 보여줍니다.

**`actor` 가 `local` 이면 관제 화면**, **`이름@cli` 면 터미널**입니다([L-101](결정사항.md#l-101)).
앞단이 있으면 관제 쪽도 이메일이 찍힙니다([L-85](결정사항.md#l-85)).
바꾸는 명령만 남습니다 — `ls`·`doctor` 같은 조회는 안 남습니다.

### ④ 열린 항목마다 운영에서 볼 곳

| 열린 것 | 운영에서 확인 |
|---|---|
| SQS 엔드포인트가 진짜 AWS | `heymoa-outbound` 큐 — **소비된 메시지가 있나** |
| AWS 자격이 들어와 있음 | CloudTrail 에서 그 시각 `heymoa-bastion-*` 의 호출 |
| ai 바깥 쓰기가 켜짐 | **Linear·GitHub 에 그 시각 만들어진 이슈** |
| 쿠키 도메인이 새는 중 | 사용자 세션 — 다른 환경에서 로그인이 튕겼나 |
| 시크릿이 운영 것 | 그 키를 **회전시킵니다.** 확인이 아니라 회전입니다 |

```bash
# ⑤ 다시 안 나게 — 검사에 항목을 더합니다
$EDITOR safety.sh
```

**고친 것보다 다시 안 나는 것이 중요합니다.** 지금 열한 항목 중 둘이 이렇게 생겼습니다 —
⑧(IMDS)은 검사가 「못 읽음」을 「안전」으로 답한 실패에서, ⑪(시크릿)은 받는 쪽만 보고
초록이라 한 실패에서 나왔습니다.

---

## F. 조용히 안 될 때

**제일 흔한 건 사고가 아니라 이것입니다.** 오류가 안 납니다.

```bash
./lab doctor 1      # 「안 터지고 조용히 안 되는 것」을 이름 대고 말해 줍니다
./lab show 1        # 이 환경의 .env — 포트와 `lab set` 으로 돌린 노브만
```

⚠️ **둘을 헷갈리지 마세요.** `show` 는 **적어 둔 것**이고 `doctor` 는 **지금 도는 것**입니다.
`AUDIO_S3_BUCKET` 처럼 compose 기본값으로 비어 있는 값은 `show` 에 **아예 안 나옵니다** —
`show | grep S3` 는 빈 줄을 내고, 그걸 「괜찮다」로 읽으면 틀립니다.

| 증상 | 십중팔구 | 확인 |
|---|---|---|
| 화자 분리가 영영 안 끝남 | `AUDIO_S3_BUCKET` 이 비어 있음 | `./lab doctor 1` |
| 로그인이 안 됨 (오류도 없음) | `__Host-` 에 `Domain` 이 붙음 | `./lab safety 1` 의 쿠키 항목 |
| 회의 요약이 안 나옴 | server↔ai 버전이 어긋남 | `qa/run.sh 1 smoke` 의 `report.md` |
| 진짜 키를 넣었는데 가짜로 돔 | `secrets.env` 가 안 닿음 | `./lab safety 1` 의 ⑩ |
| 다 healthy 인데 unhealthy 로 뜸 | actuator 8081 은 **dev·prod** | `./lab doctor 1` 의 상태 줄 |
| 컨테이너가 자꾸 다시 뜸 | 크래시 루프 | `docker inspect -f '{{.RestartCount}}' <이름>` |
| 램이 모자란 것 같음 | — | `./lab doctor 1` 끝의 메모리 표 |

시나리오를 다시 돌릴 때는 **내리지 말고** 데이터만 비웁니다:

```bash
./lab reset 1       # 테이블 비우고 valkey FLUSHALL. 마이그레이션 이력은 남깁니다
```

**DB 가 둘입니다** — `heymoa`(server)와 `heymoa_ai`(ai). `reset` 은 둘 다 돕니다.
남기는 것도 둘입니다: `flyway_schema_history` · `alembic_version`.
**한쪽만 남기면 다음 기동에서 죽습니다** — 실제로 밟았습니다:
`flyway_schema_history` 만 남기고 `alembic_version` 을 빠뜨렸더니 ai 가 `DuplicateTable` 로
죽었습니다. **저장소가 둘이라 마이그레이션 도구도 둘입니다 — 한쪽만 아는 목록은 반드시 반쪽입니다.**

2026-09-15 전 구간 확인: 데이터 0 · `flyway=48` `alembic=1` 보존 ·
`smoke` 통과 · **다음 기동 마이그레이션 exit 0**.

### 그 QA 는 어느 SHA 위에서 돌았나 · `lab up` 이 「요청과 도는 것이 다릅니다」로 끝났다

```bash
./lab deploys 1                 # 배포 이력 — dep_ID · 도는 SHA(컨테이너에서 읽은 것) · 실패 사유 · ← 지금
./lab db show <RUN ID>          # 그 실행의 배포·데이터 세대·단계·전사 대조·채팅 담당자
./lab db show F1.8              # 그 단계(F1 이면 테스트)의 업체 모드별 최근 20회 — 결과·초·규칙
cat qa/runs/<RUN ID>/deploy.json
```

`env-00N` 은 이름일 뿐이고 **배포 `dep_…` 와 데이터 세대 `data_…` 가 실체**입니다(루트 AGENTS 「식별자」).
`up`·`restart` 가 요청한 SHA 와 도는 SHA 가 다르면 배포를 `failed` 로 남기고 비0 으로 끝나며,
그 환경에서는 `qa/run.sh` 가 사전 점검 `pf:deploy` 에서 막힙니다(실행은 `infra/preflight` 로 목록에 남음). 다시 띄우면 풀립니다. 사유는 `./lab deploys N` 의 ✗ 줄 —
`web 요청 … ≠ 실제 없음 (소스 HEAD … 가 컨테이너 기동 뒤에 바뀜)` 이면 워크트리만 옮겨지고 web 이 옛 빌드인 것입니다.

### 노브 조합을 저장해 두고 재사용

```bash
./lab set 1 PYANNOTE_MODE=failed SONIOX_MODE=silent
./lab save 1 장애조합        # 노브만 저장합니다 — 포트는 안 섞입니다
./lab sets                  # 저장된 것 목록
./lab up 2 --from 장애조합   # 다른 환경에 그 조합으로
```

### 업체가 이상하게 굴 때를 만들어 봅니다

```bash
./lab set 1 PYANNOTE_MODE=failed   # 실패로 답한다
./lab set 1 PYANNOTE_DROP=1        # webhook 이 아예 안 온다
./lab set 1 PYANNOTE_SKEW=299      # 시계가 299초 앞선다 (2026-08-19 실측값)
./lab restart 1
```

### 로그를 오래 봐야 할 때

기본은 `./lab logs 1 server -f` 입니다 — **기동 실패에는 이게 제일 빠릅니다**.
환경을 내린 뒤에도 봐야 하면 그때만 켭니다([L-38](결정사항.md#l-38)):

```bash
./lab set 1 OTEL_SDK_DISABLED=false OTEL_LOGS_EXPORTER=otlp && ./lab restart 1
```

메트릭은 켜지 마세요 — Loki 는 바이트로, Prometheus 는 **활성 시리즈로** 셉니다([L-16](결정사항.md#l-16)).

---

## G. 치운다

```bash
./lab down all        # 볼륨까지 지웁니다. 랩은 원래 버리는 것입니다
./secrets.sh clean    # 진짜 키가 파일로 남아 있으면
```

박스면 **인스턴스도 끕니다.** 제일 큰 절약은 크기가 아니라 시간입니다 —
상시 $60.6/월, 하루 4h × 22일이면 $7.3/월([L-20](결정사항.md#l-20)).

---

## H. 도메인을 바꾼다

배포로 따라오는 것과 **남의 콘솔에 손으로 가야 하는 것**이 섞여 있습니다.
전체 목록은 **`./lab config`** 가 소스에서 뽑아 줍니다 — 지금 **열아홉** 군데고,
그중 **밖에 손으로 등록해야 하는 것이 여섯**입니다([L-100](결정사항.md#l-100)).
문서에 적어 둔 숫자는 **세 번 틀렸습니다.** 여기는 어디로 가는지만 적습니다.

| 가서 | 무엇 |
|---|---|
| Google Cloud 콘솔 | 승인된 리디렉션 URI — **`application.yml:43`** 의 값입니다. `success-redirect-uri` 가 아닙니다 |
| Linear 앱 설정 | Redirect URL 에 `<새 api>/v1/integrations/LINEAR/callback` |
| GitHub OAuth App | Authorization callback URL — **하나만 받습니다.** 환경이 늘면 앱을 따로 팝니다 |
| Vercel 프로젝트 | `NEXT_PUBLIC_API_BASE_URL` (Production / Preview 각각) |

**먼저 등록하고 나중에 배포합니다.** 반대로 하면 그 사이에 로그인이 깨집니다 —
그리고 깨진 모습이 **401** 이라 「토큰 문제」로 보입니다. 출처가 막히면 **403** 입니다.

## 문서의 숫자가 아직 맞나

```bash
python3 check-docs.py
```

「결정 N건」·「안전장치 열하나」·포트 범위 같은 **주장을 실제와 대조**하고,
**화면 규칙 둘**(맨 `1fr` · flex 자식의 `nowrap`)도 같이 봅니다([L-56](결정사항.md#l-56)).
하루에 손으로 다섯 번 고쳤더니 그때마다 한 곳씩 빠뜨렸습니다.

🔴 **셀 수 없는 표현은 초록으로 안 넘깁니다.** `?` 로 세우고 종료코드 1 입니다 —
「맞다」와 「못 셌다」를 가르는 것이 [L-47](결정사항.md#l-47) 의 규칙입니다.

---

## 이 문서가 틀렸을 때

**고칩니다.** 실제로 사고가 났을 때 E 의 순서가 맞았는지가 드러나고,
안 맞았으면 그 자리가 다음에 쓸 사람이 걸릴 자리입니다.
