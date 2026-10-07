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
| API 추가·변경 | `server.mjs` 의 라우터(`createServer` 안), QA 는 `qaRoute()` → 같이 `platform/openapi.yaml` → `cd ui && npm run gen`(생성 훅 `src/api/gen.ts` 도 올린다) → `npm run check` |
| 화면의 데이터 | `@/api/gen` 의 훅만 쓴다(손으로 쓴 fetch 없음). 폴링은 `refetchInterval`, 화면마다 `Boundary.tsx` 의 `Screen`(Suspense·오류·뼈대) |
| QA 조합 목록 | `qa/run.sh --list` 가 정본(`이름 설명  [스펙…]`), 그 순서가 카드 순서 — 「전체」(`all`, 도구 뺀 합집합)가 맨 앞. 없으면 `qa/tests/*.spec.ts` |
| 조합 → 동선 → 단계 카탈로그 | `labdb.mjs` 의 `parseSpec()` — `test("F1 …")`·`step("F1.8 …")` 를 정적으로 읽는다. 제목 머리 id 가 없거나 겹치면 던진다. 단계 안(또는 단계가 부르는 스펙 안 도우미)에 `expect(`·`expect.poll(`·`throw` 가 있으면 ●, `expect.soft` 만 있으면 ◐, 둘 다 없으면 ○. `/api/qa/catalog` |
| QA 기록·배포 API | `/api/qa`(SQL 로 거르기·쪽) · `/api/qa/run/<ID>` · `/api/deploys?slot=N`. 쓰는 곳은 없다 — 기록은 `labdb.mjs` 로만 |
| QA 화면 | `ui/src/components/Qa.tsx`(목록·실행·상세 · 영상 아래 소리 줄 `SoundLanes` · 업체 사용량 `UsageChip` ← digest.usage), 흐름도·조합 카드 `Flow.tsx`, 보고서 렌더 `Markdown.tsx` |
| 지금 배포(환경 화면 오른쪽 「배포」 탭, `?tab=deploy`) | `EnvView.tsx` 의 `CurrentDeploy`. 설정 표·직전 대비는 `Flow.tsx` 의 `ConfigTable`·`deployDiff`, 「기본과 다른 키」는 `server.mjs` 의 `customKeys()` |
| 화면 흐름(무엇을 어디서) | `docs.html` 의 「화면 흐름」 |
| 왼쪽 레일·바닥 띠 | `ui/src/components/Shell.tsx` |
| 작업 출력 흘리기 | `ui/src/App.tsx` 의 `watchJob`, 서버 `runLab()` |

## 규칙

- 응답 모양은 `openapi.yaml` 이 정본. `npm run check`(tsc + `scripts/check-openapi.mjs`)가 살아 있는 관제의 GET 전부를 명세에 댄다(`BASE=` 로 다른 관제). POST 는 부르지 않는다.
- 인자는 `spawn` 배열로만. 들어오는 값은 목록(슬롯·조합·서비스)으로 거른다.
- 한 환경에 작업 하나(`busySlot`). QA 는 **대기열**입니다 — `POST /api/qa/run` 은 `qa_runs` 에 `queued`(`q_<ULID>`)로 넣고, `pumpQueue` 가 동시 `LAB_QA_MAX`(기본 1)개·환경마다 하나까지 띄웁니다. 대기열은 DB 라 관제를 재시작해도 남습니다. 빼기·취소는 `POST /api/qa/cancel {id}`. 실패 배포 위에는 넣기 전에 409.
- 식별자 표기는 `ui/src/components/Id.tsx` 하나 — 접두 + 6~8자, hover 전체, 누르면 복사. `GET /api/ident/<dep_|data_>` 가 그 배포·세대와 그 위의 실행을 냅니다. 활동 기록 줄은 `act_<ULID>`.
- 보관(L-147): `labdb qa-prune` 을 하루 한 번. 바닥 띠의 「회수」는 S3 확인 전 추정. 로컬에 없는 파일은 `/api/qa/file` 이 S3 에서 냅니다.
- **기간**(`deployments.period`, 그 기간 첫 배포의 id): 화면의 기록(카드·기록 목록·직전 대비)은 고른 환경의 지금 기간만. 범위 표는 `docs.html` 「화면 흐름」. 확인: `node --test platform/period.test.mjs`(임시 DB).
- 「도는 중」은 DB 의 running + **pid 가 아직 `run.sh` 인가**(`/proc/<pid>/cmdline`). 죽었으면 읽을 때 `cut` 으로 낸다(DB 는 안 고친다).
- `qa/runs/` 파일은 `realpath` 뒤 앞머리 검사로만 낸다. html 은 글자로 낸다.
