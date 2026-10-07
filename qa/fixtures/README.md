# qa/fixtures

분류 규칙(`qa/report.py` 의 `RULES`)과 `qa/test_report.py` 가 읽는 실행 조각입니다.
`qa/runs/<RUN>` 에서 작은 증거만 **복사**했습니다(2026-09-25). 원본은 그대로이고, `labdb qa-prune` 은 `qa/runs` 만 봅니다.

| RUN | 기대 분류 |
|---|---|
| `20260923T124813Z` | `infra/cut` 확정. result.json 없음, exit 143 은 `qa_runs.json` 에만 |
| `20260923T130548Z` | 동선 2 채팅 담당자 `product/assert` 추정. 실제 원인은 테스트의 `fill()` 이 칩을 지운 것 |
| `20260923T131958Z` | `chk:transcript` → `test/wait` 추정. 원고 끝 두 줄 누락 |
| `20260924T043522Z` | `infra/stale` 추정. 동선 1 화자·동선 2 채팅 칩이 한 묶음(`req_web` null, `act_web` e05ff05) |
| `20260925T025221Z` | 동선 1 `infra/token` 추정(`?session=expired`), 동선 2 `test/dependency` |
| `20260923T233858Z` | 통과 기준. `meeting_analysis_requests` requests=1·callbacks=1 |
| `20260925T025638Z` | 통과. 할 일 거짓 통과, 담당 aria(`steps/15-할일-목록.aria.yml`) |
| `20260925T083534Z` | `infra/preflight` 확정, 증거 `pf:token B 401` (2단계 (a): 서명을 망가뜨린 B state 로 two-accounts) |
| `20260925T082749Z` | `infra/preflight` 확정, 증거 `pf:deploy dep_01M3BFN61RYMCQ7T2G5BTY70EF` (2단계 (f): 사본 DB 에서 배포를 failed 로 둠. `qa_runs.json` 의 배포 행은 되돌린 뒤 읽어 ok, 돌 때의 failed 는 `deploy.json`) |
| `20260925T152222Z` | F2.6·F3.4 `test/fixed` 추정(L-160). `f34-reopen-get.json` 은 F3.4 다시 연 뒤 첫 GET 의 진짜 응답(messages 뺌) — `resume.test.mjs` |
| `20261007T120103Z` | F2.9·F2.6·F5.1 등 `infra/vendor-credit` 확정. ai.log 는 APIStatusError·실행 지표 줄만, `vendor.json` 은 그날 `/credits` 로 읽은 값(100.04/100) |
| `20260925T153159Z` | 통과. 152222Z 와 제품 SHA 같고 lab 만 다름(644dd67→4efd9b4) |

| 파일 | 내용 |
|---|---|
| `result.json` `events.jsonl` `deploy.json` `exit` `db.txt` `transcript.*` `checks.json` `observations.json` | 원본 그대로(있는 것만) |
| `preflight.json` `seed.log` | 사전 점검 기록(2단계 뒤 실행만). 토큰 값은 없고 exp 만 |
| `pw/<테스트>/error-context.md` | `# Error details` 절만 |
| `logs/{server,ai,web}.log` | 실패 단계 창 ±60초의 줄만. 원래 줄 번호·창은 `logs/range.json` |
| `steps/*.aria.yml` | 실패 캡처(`실패지점`)의 접근성 트리 |
| `qa_runs.json` | 관제 DB 의 `qa_runs`·`qa_steps`·`qa_checks`·배포 행(2026-09-25 읽음). 비밀은 원래 sha256 앞 12자, 실행자(`actor`) 메일은 `(지움)` |
