# heymoa-lab — 에이전트가 처음 읽는 곳

한 호스트에서 heymoa 한 벌(server·ai·web·postgres·valkey …)을 `env-00N` 으로 여러 개 띄우는
CLI `./lab` 과, 그 위에서 도는 브라우저 회귀 `qa/` 입니다. 박스는 EC2 `i-025c1d73572dd98d1`,
경로 `/home/ec2-user/heymoa-lab`, 자체 git 저장소이고 원격이 없습니다(2026-09-23 확인).

이 파일은 입구입니다. 설명의 정본은 따로 있고 여기는 가리키기만 합니다.

| 할 일 | 읽을 것 |
|---|---|
| 띄우기 · 노브 · 바깥 의존 | [README.md](README.md) |
| 붙여 넣을 명령 · 사고 순서 · 조용히 안 될 때 | [RUNBOOK.md](RUNBOOK.md) |
| 브라우저 회귀(QA) | [qa/AGENTS.md](qa/AGENTS.md) → [qa/README.md](qa/README.md) |
| 왜 그렇게 정했나 (L-NN) | [결정사항.md](결정사항.md) — 길어서 번호로 찾습니다 |
| 제품 저장소에 얹을 것 | [patches/README.md](patches/README.md) |
| 명령 목록 | `./lab help` |

## 표준 흐름 (QA)

```bash
./lab up 1 server=<40자 SHA> ai=<40자 SHA> web=<40자 SHA> --origin public
qa/run.sh 1 smoke            # 조합: qa/run.sh --list. seed(QA 계정·토큰)와 사전 점검은 run.sh 가 매번 합니다
```

결과 위치와 해석 순서는 [qa/AGENTS.md](qa/AGENTS.md).

## 식별자 — 무엇 위에서 돌았나

`env-001` 은 **슬롯 이름일 뿐**입니다. 같은 이름 아래 SHA·설정·DB 가 바뀝니다. 그래서 넷을 따로 셉니다.

| 이름 | 모양 | 언제 바뀌나 |
|---|---|---|
| 슬롯 | `env-00N` | 안 바뀝니다 (포트·주소의 자리) |
| 배포 | `dep_<ULID>` | `lab up`·`lab restart` 한 번마다. 요청 SHA 와 **컨테이너에서 읽은** SHA(이미지 태그·digest, web 은 마운트한 소스의 HEAD), 설정 스냅샷(`.env` 전체 — 이름에 KEY·SECRET·TOKEN·PASSWORD 가 든 값은 sha256 앞 12자), 실행자, 시각 |
| 데이터 세대 | `data_<ULID>` | postgres 볼륨이 새로 생길 때(볼륨 CreatedAt 으로 가름)와 `lab reset`. SHA 만 바꿔 다시 올리면 배포는 새것, 데이터 세대는 그대로 |
| 실행 | `qa/runs/<RUN ID>` | `qa/run.sh` 한 번. 시작할 때의 배포·데이터 세대에 묶입니다 |
| 기간 | 그 기간 첫 배포의 `dep_<ULID>` (`deployments.period`) | `lab up` 부터 `lab down` 까지. `restart`·다시 `up` 은 같은 기간, 내렸다 올리면 새 기간. 관제 화면의 기록은 지금 기간만 보입니다 |

- **정본**: 관제 DB `platform/data/lab.db`(SQLite, git 밖). 쓰는 길은 `platform/labdb.mjs` 하나 — `lab`·`qa/run.sh` 가 부릅니다. 관제는 읽기만.
- **보기**: `./lab deploys [N]` · `./lab db runs` · `./lab db show <dep_…|data_…|RUN ID>` · `./lab db show F1.8`(그 단계의 최근 20회) · `node platform/labdb.mjs help`
- 🔴 **요청≠실제면 실패입니다.** `up`·`restart` 가 끝에 컨테이너를 읽어 요청 SHA 와 견주고, 다르면 배포를 `failed` 로 남기고 **비0 으로 끝납니다.** `lab` 이 도중에 죽어도(`die`) 그 배포는 `failed` 로 남습니다.
- 🔴 **실패 배포 위에서는 QA 가 안 돕니다** — `run.sh` 의 사전 점검 `pf:deploy` 가 막고, 그 실행은 RUN id·`infra/preflight`·`pf:deploy <dep_ID>` 로 목록에 남습니다(`QA_ALLOW_FAILED_DEPLOY=1` 로 넘김). 관제 「실행」도 같습니다.
- web 은 소스 HEAD 가 **컨테이너 기동 뒤에** 바뀌었으면 옛 빌드로 봅니다(실제 SHA 없음). `up`·`restart` 는 그때 web 만 다시 만듭니다.
- `lab` 을 안 지나고 바뀐 것은 QA 시작 때 읽어서 `observe` 배포로 남깁니다. `set`·`unset` 은 파일만 바꾸므로 배포가 아닙니다 — `restart` 가 새 배포입니다.

## 관제 화면

`https://lab.realillust.com` (Cloudflare Access 뒤). 환경 띄우기·로그·**지금 배포**(설정 표·직전 대비·이 배포의 QA — 옛 배포는 식별자 ↗), 그리고 **QA 탭** — 조합 카드에 올리면 흐름도(동선·단계·판정 모양 ● 멈춤 · ◐ 판정·계속 · ○ 기록·지난 결과)가 나오고, 실행 전에 대상 배포와 예상 시간을 한 번 더 보여 줍니다. 실행 상세 요약의 「기준」으로 두 실행을 견줍니다(`?base=`). 흐름별 위치는 `/docs` 「화면 흐름」. 터미널에서 돌린 QA 도 「도는 중」으로 보입니다. 고치는 법은 [`platform/AGENTS.md`](platform/AGENTS.md). `systemctl restart heymoa-lab-ui` 는 관제가 띄운 QA 실행까지 죽입니다.

## 하지 말 것

- **`./lab down`** — 볼륨까지 지우고 `envs/env-00N/` 을 지웁니다. 남이 쓰는 중일 수 있습니다.
  데이터만 비우려면 `./lab reset N`, 설정만 바꾸려면 `./lab set` → `./lab restart N`.
- **ref 에 브랜치 이름**(`dev`) — 박스는 server·ai 를 fetch 못 해서 `lab up` 이 멈춥니다. 40자 SHA 로 줍니다.
  web 은 fetch 실패를 무시하고 박스에 있는 커밋으로 워크트리를 만듭니다(없으면 멈춤).
- **구글 로그인을 자동화** — `qa/seed.sh` 가 계정·워크스페이스를 DB 에 넣고 토큰을 만듭니다.
- **`envs/*/.env` 손편집** — `./lab set` / `./lab unset` 을 씁니다.
- **두 벌을 동시에 기동** — 2 vCPU 라 서로 굶습니다(RUNBOOK A).
- 파일·폴더 이동·삭제는 사람에게 먼저 묻습니다.

## 함정

| 무엇 | 지금 |
|---|---|
| `server=local` + ECR 고정 `ai` 를 섞으면 굽기를 건너뜀 | 고침 — 슬롯 `.env` 에 `*_IMAGE` 가 없는 것만 먼저 굽습니다 |
| 한쪽만 ref 를 주면 고정한 쪽이 로컬 나무로 덮여 구워짐 | 고침 — 위와 같은 자리 |
| `SERVER_CONTEXT`·`AI_CONTEXT` 가 셸에만 있어 `restart` 가 기본 태그로 돌아감 | 고침 — `up` 이 `.env` 에 적습니다. 되돌리기: `./lab unset N SERVER_CONTEXT` |
| web `.next` 볼륨의 Turbopack 캐시로 `next/font/google queries have exactly one entry` 연속 실패 | 고침 — web 컨테이너가 뜰 때마다 `.next` 를 비웁니다(compose.yml) |
| `./lab show` 는 적어 둔 것, 도는 것이 아님 | `./lab doctor N` · `./lab knobs N` 이 컨테이너에 묻습니다 |
| `.git` 이 root 소유로 막힘 | `sudo chown -R ec2-user .git`. `compose.yml` 은 ec2-user 소유라 `sudo` 없이 고칩니다(2026-09-25 확인) |
| `proxy sync` 에 `LAB_DOMAIN` 이 필요 | `LAB_DOMAIN=realillust.com ./lab proxy sync` |
| IMDS hop limit 이 2 | 2026-09-23 확인. 바꾸는 법은 RUNBOOK B-1 (EC2 변경 — 승인 필요) |
| `up 1 … web=<SHA>` 가 ✗ 를 찍고도 옛 web 이 계속 돌았고 그 위의 QA 결과가 옛 web 것이었음 | 고침 — 배포가 `failed` 로 남고 QA 가 거기서 안 돕니다. 워크트리를 제자리에서 옮기면 web 을 다시 만듭니다(2026-09-23) |
| `python3 check-docs.py` 가 ✗ | `결정사항.md` 의 옛 언급 등. 이력이라 안 고쳤습니다 |
| `lab up` 이 시크릿을 매번 다시 받으며(269a078) dev 시크릿의 옛 버킷 이름 `heymoa-lab-audio`(지워짐)로 녹음 적재가 `NoSuchBucketException` → 중지가 안 끝남(20261007T112325Z) | 고침 — `secrets.sh` 가 `AUDIO_S3_BUCKET` 은 받지 않고 랩 것(`heymoa-lab`, L-152, `LAB_AUDIO_BUCKET`)을 씁니다 |

## 부작용 없이 확인하는 것

`bash -n lab` · `./lab ls` · `./lab show N` · `./lab deploys N` · `./lab db runs` · `./lab doctor N` · `./lab knobs N` · `./lab safety N` ·
`python3 check-docs.py` · `qa/run.sh --list` · `qa/run.sh N <조합> --list`
