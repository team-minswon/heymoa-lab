# 관제 대시보드 (platform/ + ui/)

https://lab.realillust.com/ — 랩의 환경을 띄우고 내리고 로그를 보고, QA 를 돌리고 결과를 보는 화면.

## 무엇

- `platform/server.mjs` — node 내장 모듈만 쓰는 서버 하나(의존 0). `./lab` 과 `qa/seed.sh`·`qa/run.sh` 를 spawn 하고 출력을 SSE 로 흘린다. 떠 있는 것은 도커와 `envs/`, 이력(배포·데이터 세대·QA 실행)은 **관제 DB** 를 읽는다. **누가 무엇을 눌렀나**는 `audit.jsonl`.
- `platform/labdb.mjs` — 관제 DB(`platform/data/lab.db`, `node:sqlite`, git 밖). **쓰는 길은 이 CLI 하나**다 — `lab`(deploy-start·deploy-finish·slot-down·data-reset·web-stale)과 `qa/run.sh`(qa-start·qa-finish)가 부르고, 관제는 `openDb()` 로 읽기만 한다. 스키마는 파일 맨 위 `MIGRATIONS`(버전 표 `schema_version`) — 고칠 때는 **뒤에 한 덩어리를 더한다.** 실행자는 `LAB_ACTOR`(관제가 이메일을 넣는다) → 없으면 `$USER`.
- `platform/dist/` — `ui/` 빌드 산출물. 커밋한다.
- `ui/` — React 19 + Vite + Tailwind 4 + base-ui. 화면: 환경 · 새 환경 · QA(실행·기록·결과) · 기록 · 문서.

## 어떻게 띄우나

- systemd `heymoa-lab-ui.service` (ec2-user, `LAB_BIND=0.0.0.0`, 포트 7070). Cloudflare 터널 → Access → 7070.
- 루프백이 아니면 `cf-access-authenticated-user-email` 헤더가 없을 때 403. 박스에서 확인: `curl -H 'cf-access-authenticated-user-email: 나@local' localhost:7070/api/qa`
- 화면 고친 뒤: `cd ui && npm run build && sudo systemctl restart heymoa-lab-ui` (서버만 고쳤으면 restart 만).
- 🔴 restart 는 서비스 cgroup 을 통째로 죽인다 — **관제가 띄운 `lab up`·QA 실행도 같이 죽는다.** 환경 컨테이너는 안 죽는다. 도는 작업이 없을 때 한다.
- 화면을 헤더 없이 보려면: `LAB_PORT=7072 LAB_BIND=127.0.0.1 node platform/server.mjs` + SSM 포트 포워딩. 🔴 이 사본도 진짜 `lab`·QA 를 부른다.

## 어디를 고치나

| 하려는 것 | 자리 |
|---|---|
| API 추가 | `server.mjs` 의 라우터(`createServer` 안), QA 는 `qaRoute()` |
| QA 조합 목록 | `qa/run.sh --list` 가 정본(`이름 설명  [스펙…]`). 없으면 `qa/tests/*.spec.ts` |
| 조합 → 동선 → 단계 카탈로그 | `server.mjs` 의 `parseSpec()` — `test("…")`·`test.step("…")` 를 정적으로 읽는다. 단계 안에 `expect(`·`expect.poll(`·`throw` 가 있으면 판정(●), `expect.soft` 만 있으면 기록(○). `/api/qa/catalog` |
| QA 기록·배포 API | `/api/qa`(SQL 로 거르기·쪽) · `/api/qa/run/<ID>` · `/api/deploys?slot=N`. 쓰는 곳은 없다 — 기록은 `labdb.mjs` 로만 |
| QA 화면 | `ui/src/components/Qa.tsx`(목록·실행·상세), 흐름도·조합 카드 `Flow.tsx`, 보고서 렌더 `Markdown.tsx` |
| 배포 이력(환경 화면) | `EnvView.tsx` 의 `DeployTimeline` |
| 왼쪽 레일·바닥 띠 | `ui/src/components/Shell.tsx` |
| 작업 출력 흘리기 | `ui/src/App.tsx` 의 `watchJob`, 서버 `runLab()` |

## 규칙

- 인자는 `spawn` 배열로만. 들어오는 값은 목록(슬롯·조합·서비스)으로 거른다.
- 한 환경에 작업 하나(`busySlot`), QA 는 전체에 하나(관제가 띄운 것 + DB 에 running 인 터미널 실행). 겹치면 409, 큐에 안 쌓는다.
- 「도는 중」은 DB 의 running + **pid 가 아직 `run.sh` 인가**(`/proc/<pid>/cmdline`). 죽었으면 읽을 때 `cut` 으로 낸다(DB 는 안 고친다).
- `qa/runs/` 파일은 `realpath` 뒤 앞머리 검사로만 낸다. html 은 글자로 낸다.
