# heymoa-lab — 에이전트가 처음 읽는 곳

한 호스트에서 heymoa 한 벌(server·ai·web·postgres·valkey …)을 `env-00N` 으로 여러 개 띄우는
CLI `./lab` 과, 그 위에서 도는 브라우저 회귀 `qa/` 입니다. 박스는 EC2 `i-025c1d73572dd98d1`,
경로 `/home/ec2-user/heymoa-lab`, 자체 git 저장소이고 원격이 없습니다(2026-09-23 확인).

이 파일은 입구입니다. 설명의 정본은 따로 있고 여기는 가리키기만 합니다.

| 할 일 | 읽을 것 |
|---|---|
| 띄우기 · 노브 · 무엇이 진짜/가짜인가 | [README.md](README.md) |
| 붙여 넣을 명령 · 사고 순서 · 조용히 안 될 때 | [RUNBOOK.md](RUNBOOK.md) |
| 브라우저 회귀(QA) | [qa/AGENTS.md](qa/AGENTS.md) → [qa/README.md](qa/README.md) |
| 왜 그렇게 정했나 (L-NN) | [결정사항.md](결정사항.md) — 길어서 번호로 찾습니다 |
| 제품 저장소에 얹을 것 | [patches/README.md](patches/README.md) |
| 명령 목록 | `./lab help` |

## 표준 흐름 (QA)

```bash
./lab up 1 server=<40자 SHA> ai=<40자 SHA> web=<40자 SHA> --origin public
qa/seed.sh 1
qa/run.sh 1 smoke            # 조합: qa/run.sh --list
```

결과 위치와 해석 순서는 [qa/AGENTS.md](qa/AGENTS.md).

## 관제 화면

`https://lab.realillust.com` (Cloudflare Access 뒤). 환경 띄우기·로그·셸, 그리고 **QA 탭** — 조합을 골라 실행·취소하고 지난 실행의 보고서·캡처·영상·로그를 봅니다. 고치는 법은 [`platform/AGENTS.md`](platform/AGENTS.md). `systemctl restart heymoa-lab-ui` 는 관제가 띄운 QA 실행까지 죽입니다.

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
| `compose.yml` 이 root 소유 | 고칠 때 `sudo`. `.git` 이 root 소유로 막히면 `sudo chown -R ec2-user .git` |
| `proxy sync` 에 `LAB_DOMAIN` 이 필요 | `LAB_DOMAIN=realillust.com ./lab proxy sync` |
| IMDS hop limit 이 2 | 2026-09-23 확인. 바꾸는 법은 RUNBOOK B-1 (EC2 변경 — 승인 필요) |
| `python3 check-docs.py` 가 ✗ 4곳 | `결정사항.md` 의 옛 `lab smoke` 언급. 이력이라 안 고쳤습니다 |

## 부작용 없이 확인하는 것

`bash -n lab` · `./lab ls` · `./lab show N` · `./lab doctor N` · `./lab knobs N` · `./lab safety N` ·
`python3 check-docs.py` · `qa/run.sh --list` · `qa/run.sh N <조합> --list`
