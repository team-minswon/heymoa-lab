# qa — 에이전트가 처음 읽는 곳

**LLM 이 클릭하지 않습니다.** Playwright 가 스펙(`tests/*.spec.ts`)에 적힌 순서대로 박스 안
컨테이너에서 공개 주소(`https://env-00N.realillust.com`)로 들어가 실행합니다. 판정은
`expect`(화면) · DB(`check.sh`) · 컨테이너 로그입니다. 업체 판단(화자 수·요약 품질)은 `expect.soft`.
업체는 진짜라 요금이 나갑니다. 설명의 정본은 [README.md](README.md) 입니다.

## 흐름

```bash
./lab up 1 server=<40자 SHA> ai=<40자 SHA> web=<40자 SHA> --origin public   # 저장소 루트에서
qa/run.sh 1 smoke             # 조합 이름 또는 스펙 경로. 첫 줄 RUN=<ID>, Playwright 출력은 runs/<ID>/stdout.log
```

`run.sh` 는 시작할 때 **관제 DB 에 running 으로 들어가고**(터미널 실행도 관제에 「도는 중」으로 보입니다), 끝나면 pass·fail·cut 과
Playwright 단계 결과(`qa_steps`)·전사 대조·채팅 담당자·DB 판정(`qa_checks`)을 채웁니다. 실행은 시작 때의 **배포(`dep_…`)·데이터 세대(`data_…`)** 에 묶이고,
실행 폴더에 `deploy.json`(그 배포 스냅샷), `report.md` 맨 위에 도는 SHA 셋이 적힙니다. 식별자 모델은 [루트 AGENTS](../AGENTS.md#식별자--무엇-위에서-돌았나).
`run.sh` 는 행을 만든 뒤 매번 `seed.sh`(QA 계정 A·B·워크스페이스·토큰 12시간, 출력은 `seed.log`)를 돌리고 **사전 점검**(`preflight.json`)을 봅니다.
막으면 Playwright 없이 `exit 1` 로 끝나고, 실행은 `cause=infra/preflight` 와 note(첫 증거, 예: `pf:token B 401`)로 목록에 남습니다. 따로 보기: `./lab qa preflight N`.

| 항목 | 막음 |
|---|---|
| `pf:deploy` | 지금 배포가 `failed` (억지로: `QA_ALLOW_FAILED_DEPLOY=1` — 딱지만) |
| `pf:web` | 공개 주소 `/` 가 5분 안에 200 이 아님 — `docker logs heymoa-env-00N-web-1` |
| `pf:seed` | `seed.sh` 가 비0 — `runs/<ID>/seed.log` |
| `pf:token` | A·B 가 테스트가 쓸 state(`QA_STATE_A/B`)로 `/v1/users/me` 200 이 아님. 토큰마다 exp 를 적습니다(값은 안 적음) |
| `pf:keys` | 업체 키(Soniox·pyannote·LLM)가 비었거나 compose 더미 기본값 (이름만 적음) |
| `pf:ses` | 초대 메일 발송이 켜졌는데 SES 엔드포인트가 ministack 이 아님 · `LAB_AWS_DIR` · 엔드포인트 무시 설정 (L-158, 배포도 같은 규칙으로 failed) |
| `pf:disk` | `/` 여유 3GiB 미만 (10GiB 미만은 딱지) |
| `pf:behind` · `pf:lab` | 막지 않음. SHA 가 dev·기준 통과보다 뒤인지(`web ↓17`, 지정했으면 `옛 버전(지정)`), 모르면 null · lab HEAD |

돈 들이지 않고 토큰 실패 재현: 서명을 망가뜨린 사본으로 `QA_STATE_B=state/<사본>.json qa/run.sh 2 two-accounts`.

결과는 `qa/runs/<ID>/` → `s3://heymoa-lab/qa/runs/<ID>/` 로 올라가고, 로컬(맥)에서 받습니다:

```bash
aws s3 sync s3://heymoa-lab/qa/runs/<ID>/ ~/Desktop/heymoa/lab-evidence/qa-runs/<ID>/ --profile heymoa
```

`qa/runs` 는 prune 과 S3 만료로 사라집니다. 분류 규칙이 읽는 실행 조각은 `qa/fixtures/<RUN>/` 에 **복사해** git 에 둡니다(prune 대상 아님). 무엇이 들었는지는 [`fixtures/README.md`](fixtures/README.md).

## 조합

정본은 `run.sh` 맨 위 `COMBOS` — `qa/run.sh --list`(그 순서가 관제 카드 순서). 고를 테스트만 보기: `qa/run.sh 1 <조합> --list`. 뜻은 [README.md](README.md) 표.

- **「전체」(`all`) = 정기 회귀 전부.** 도구(`TOOLS`, 지금 `explore`)를 뺀 모든 조합의 스펙 합집합을 `run.sh` 가 만들어 맨 앞에 둡니다 — 손으로 적지 않아 조합을 더하고 빼도 안 어긋납니다.
- 새 흐름은 단위·IT 가 못 보는 것(진짜 업체·진짜 큐·서비스 사이 시간·화면)일 때만 더합니다(루트 CLAUDE.md 「검증」).
- 세트가 필요한 조합은 환경 `.env` 에 세트의 줄이 없으면 `./lab up N --from <세트>` 로 띄우라며 멈춥니다. 지금 세트가 필요한 조합은 없습니다.

## 실패를 물으면

1. 확정 infra(cut·preflight·확정 token)는 증거가 lab 쪽(pf:·note·토큰 exp)이다. 제품 코드를 읽지 않고 「다음」 명령을 사람에게 제안한다.
2. 추정이면 증거 줄 하나를 --log 나 --full 로 한 번만 확인한다. 확인하지 못하면 "추정"이라고 답한다.
3. unknown 일 때만 report.md → trace 순서로 내려간다.
4. SSM 을 세 번 넘게 썼으면 멈추고 무엇이 모자랐는지 보고한다.
5. 답은 네 줄로 한다: 규칙 id · 한 줄 · 증거(파일:줄 그대로) · 다음 행동. 분류가 틀렸으면 qa/report.py RULES 의 몇 번째인지 적어 보고한다. 이슈는 만들지 않는다.

`./lab qa why <RUN>[#<ref>]` 는 읽기만 합니다 — DB(`qa_runs.digest`) → 로컬 `digest.md` → S3 순서라 prune·S3 만료 뒤에도 요약은 열립니다.
ref 는 테스트 `F1` · 단계 `F1.8` · 판정 `chk:transcript` · 관찰 `obs:dup-task` · 사전 점검 `pf:token` · 업체 사용량 `usage`. 모르는 ref 면 exit 2 와 그 실행의 ref 목록.
`--log [N]`(단계 창 ±5초의 경고 이상, 3KB 이하) · `--full`(Error details 전체·소스 ±5줄·실패 URL)은 원자료(로컬 20건·S3 7일)가 있을 때만. `why last [N]` 은 마지막 실패.
분류 규칙은 `qa/report.py` 의 `RULES` 한 표(위에서부터 처음 맞는 것, 픽스처가 있는 것만). LLM 업체 크레딧 소진은 `infra/vendor-credit` 확정 — ai 로그의 `APIStatusError` 에 402·credit 글자가 있거나, `run.sh` 가 실행마다 남기는 `vendor.json`(OpenRouter 사용/충전, 숫자만)이 바닥일 때. APIStatusError 만으로는 아닙니다. 틀렸으면 그 실행 조각을 `qa/fixtures/` 에 넣고 `qa/test_report.py` 에서 빨간 것을 먼저 본 뒤 고치고 `./lab qa reclassify all`.

## 결과를 읽는 순서

0. `./lab qa why <RUN>` — 규칙 id · 한 줄 · 증거(파일:줄) · 다음(= `digest.md`). 직접 `run.sh` 를 돌렸으면 첫 줄 `RUN=` 을 잡고, 끝나면 마지막에 찍힌 요약과 `./lab qa why <RUN>` 줄을 봅니다
1. `report.md` — 배포·SHA · 단계 결과 · DB 판정(`CHECK`) · 로그와 브라우저 이벤트 시각순 · 전사 대조 · 채팅 담당자 판정 · 사람이 할 일
2. `db.txt` — 노트마다 `check.sh` 원문
3. `logs/{server,ai,web}.log` · `events.jsonl` — `web.log` 0줄은 정상(`next start` 는 요청을 안 찍습니다)
4. `pw/<테스트>/video-{A,B}/*.webm` · `trace.zip`(`npx playwright show-trace`) · `steps/`

## 흐름 밖의 판정 — `chk:<이름>`

| 이름 | 어디서 | 통과 |
|---|---|---|
| 전사 대조 `transcript` | `run.sh` 뒤 `transcript_check.py` — 원고(`run.sh` 가 실행 폴더에 복사한 `lines.txt`)와 실시간 전사 | 기준(파일 맨 위 상수) 미달이면 **실행 실패** |
| 채팅 담당자 `chat-assignee` | F2.8 — 현재 회의 범위 채팅에 「누가 무슨 할 일을 맡았어? 담당자 이름으로 알려줘」 | 답에 「박지훈」이나 「이서연」이 있고 「확인되지 않」·「발화자」가 없음. `expect.soft` 라 멈추지 않고 실패로 셉니다 |
| DB `db-closed:<T>` (F1·S1·S4) | `check.sh N 노트 <T>` 끝의 `CHECK` 줄(판정 본체는 `report.py checks`) | 회의 ENDED · 열린 세션 0 · 오디오가 있는 세션마다 COMMITTED bytes>0 |
| `db-segments:F1` | 〃 | 전사 조각 > 0 |
| `db-diarization:<T>` (F1·S1·S4) | 〃 — `diarization_jobs` 최신 행과 `diarization_turns` | 참여자 3 · `SUCCEEDED` · 나온 화자 3. 원고 목소리가 셋이고 참여자 수가 pyannote `maxSpeakers` 가 됩니다(server `DiarizeOptions.forMeeting`) — 참여자 둘이면 셋째 목소리가 남에게 붙습니다(20261007T125623Z S1·S4). 참여자는 `meeting.ts` 의 `PEOPLE`·`addParticipants`, 화자 지정은 `assignSpeakers` 하나로 |
| `db-analysis-once:F1` | 〃 | `meeting_analysis_requests` requests·callbacks 가 꺼짐 1·1, two-phase(ANALYSIS_TWO_PHASE=true, check.sh 가 TWO_PHASE= 줄로 환경 값을 찍음) 2·2 (A·B 두 건) (`analysis_jobs` 는 통과 실행에서도 0행이라 안 봄) |
| `db-tasks:F1` | 〃 — F2.6 이 events 의 `tasks` 줄에 남긴 그 할 일 id | 이 프로젝트 할 일 ≥ 1, 그 할 일에 `(QA 수정)`. F2.6 기록이 없으면 `skip` |
| `db-s1-end:S1` | 〃 | A 세션이 모두 `COMPLETED`·`end_reason` 없음(중지로 닫힘), 노트 `recording_seal=COMPLETE` |
| `db-s4-turns:S4` | 〃 | 세션 소유가 A→B 로 교대, 시간이 겹치지 않음, `note_offset_ms` 가 늘어남 |
| 초대 메일 `mail:I1` | `run.sh` — 발송이 켜진 실행에서 I1.2 가 초대를 만들었을 때(메일을 못 받아 I1.3 이 시간 초과여도 냅니다) | server 로그의 「초대 이메일 발송 완료」 수 ≤ ministack 이 이 실행 동안 받은 수. 많으면 어딘가 딴 데로 나간 것 |
| `db-deleted:D1` | `check.sh N 노트 D1` — 지운 노트의 흔적. 정리가 아웃박스 → ai 큐로 몇 초 걸려 60초까지 다시 봅니다 | server `note_id` 열이 있는 표 전부 + `notes` · ai 같은 표(묘비 `deleted_notes` 는 설계대로 남아 뺌) · S3 `s3://$AUDIO_S3_BUCKET/notes/{id}/` 가 모두 0. S3 를 못 읽으면(-1) 실패 |
| `db-drain` | 실행마다 한 줄 — `check.sh N --drain <이 실행의 노트…>`. 도는 중이면 `QA_DRAIN_SEC`(기본 300)까지 10초마다 다시 봅니다 | 이 실행에서 `ENDED` 인 노트 수 = 결과(`callback_body`)가 저장된 노트 수(거절·상한 초과는 종결로 안 셈) · ministack 큐 넷(회의 분석 `queue`·프로젝트 분석 `pqueue`·ai `aiqueue`·발신 `outqueue`)이 보임/안보임 0/0 이고 각 DLQ 에 이번 판에 는 것이 없음 · `outbox_events` 의 밀린 PENDING(`next_attempt_at <= now()`) 0. 삭제가 20분 뒤로 예약한 두 번째 오디오 정리는 밀린 것이 아니라 안 셉니다. 큐·아웃박스는 환경 전체라 판 시작 때 `--drain0` 으로 잔여를 찍습니다(`drain0.txt`) — DLQ 는 이번 판에 는 만큼만 보고, 큐·아웃박스 잔여가 끝까지 안 빠지면 `skip 판정 불가 · 앞 판 잔여 N` |
| `check-sh:<T>` | `run.sh` — check.sh 가 비0 으로 끝났거나 `CHECK` 줄을 하나도 못 냈을 때(psql 오류·`report.py checks` 예외·컨테이너 이름) | 이 줄이 있으면 늘 fail. DB 판정이 조용히 빠진 채 초록이 되지 않게 합니다. 분류는 `unknown` |

모두 `report.md` 와 `./lab db show <RUN ID>` 의 `checks` 에 한 줄씩 들어갑니다. `CHECK … fail` 이 하나라도 있으면 실행 실패입니다(`run.sh`).
테스트가 통과해도 판정을 못 한 단계(F3.2·F3.4 `긴 답 아님` — 닫기 전에, 또는 다시 열기 전에 답이 끝남)는 report.md 의 ⚠️ 와 `why` 의 「판정 불가」로 보입니다 — 통과로 읽지 않습니다.
대기값은 `qa/tests/kit.ts` 의 `WAIT` 한 곳(줄마다 출처)이고, 실측은 events 의 `wait` 줄입니다. 다시 잴 때는 `./lab db show <단계>` 의 초 칸을 봅니다.

## 실시간 정리 · 분석 시간 · 개념 요약 · 업체 사용량

- `live-time` — F1.4 녹음 시작 → 첫 실시간 정리 후보가 원장(`GET /v1/notes/{id}/proposals`)에 설 때까지의 `ms`(녹음 대기 안에 안 오면 null). F1.10 은 종료 뒤 원장에 후보가 있고, 같은 유형·같은 내용의 열린 후보가 둘이 아니며(`liveProblems`), 「타임라인」 탭의 「전체 N」이 원장(안건 뺌)과 같은지 봅니다.
- F2.10 은 `GET /v1/notes/{id}/meeting-review/summary` 의 요약(lead)이 `SUCCEEDED`·문장 있음·회의 낱말(출시·결제·알림)을 담는지(`summaryTextProblems` — 성공인데 문장이 비면 실패), F2.11 은 검토 완료 뒤 「타임라인」 「전체 N」이 원장(안건 뺌)과 같고 불러오는 중·오류가 없는지 봅니다. 타임라인은 녹음 중 원장 그대로라 검토본 수와는 견주지 않습니다.
- `analysis-time` — F2 가 시작하면서 `GET /v1/notes/{id}/analyses/flow` 를 3초마다 봐서 회의 종료(F1.7 의 `note.ready`) → 흐름 `REVIEWABLE`·`CONFIRMED`·`ANALYSIS_FAILED` 까지의 `ms`.
- `project-summary-time` — F2.5 검토 완료 직후부터 3초마다 개념 요약을 봐서, 확정이 올린 승인 판 이상의 결과가 생길 때까지의 `ms`(F5.1 이 이어 받습니다).
- 둘 다 `upperBound: true` 면 첫 조회에 이미 끝나 있었던 것 — 실제는 그 값보다 짧습니다. events 줄이라 report.md 타임라인에 `LIVE-TIME`·`ANALYSIS-TIME`·`PROJECT-SUMMARY-TIME` 으로 보입니다.
- 개념 요약은 web 에 화면이 없습니다(web dev 9eece1c 기준). F5 는 env 네트워크에서 server internal API(`http://server:8080/internal/v1/projects/{id}/knowledge/concept-summary`, compose 기본 토큰 `lab-internal-<env>`)를 직접 봅니다. `LAB_INTERNAL_TOKEN` 을 바꾼 env 에선 F5 가 401 로 실패합니다. 프로젝트 분석 큐·DLQ 는 `db-drain` 이 봅니다.
- **업체 사용량** — `report.py usage()` 가 이 실행의 로그만 셉니다: Soniox 는 server 「전사 세션 완료 … audioBytes」(÷32,000 = 초), pyannote 는 「합본 준비 완료 … samples」(÷16,000), LLM 은 ai 「실시간 classifier 호출」·「실행 지표」(모델이 안 찍혀 정책 기본)·「임베딩 호출」의 토큰. 단가는 `qa/prices.json` 한 곳(출처·확인 날짜, pyannote 는 유로). 줄이 없으면 「측정 안 됨 — 까닭」, 단가가 없으면 「단가 미정」. report.md 「업체 사용량」 · `why` 머리 아래 한 줄 · `why <RUN>#usage` · 관제 실행 상세 머리 「업체 $…」(hover 자세히). 확인: `python3 qa/test_usage.py`.

## 함정

- 테스트·단계 제목 머리의 id(`F1`·`F1.8`)가 기준 비교·이력·`./lab db show F1.8` 의 열쇠입니다. **한 번 쓴 번호는 다시 쓰지 않습니다** — 단계를 빼면 번호를 비워 두고, 새 단계는 그 테스트의 다음 빈 번호를 받습니다. 없거나 겹치면 `/api/qa/catalog` 와 `platform/qa-ids.test.mjs` 가 빨갛습니다. 단계는 kit 의 `step()` 으로 씁니다(`test.step` 직접 쓰지 않음).

- 동선 2 는 **같은 실행**의 `runs/<ID>/note.url` 만 씁니다. 동선 1 이 회의를 끝내지 못하면(F1.7 의 `note.ready` 가 없음) 동선 2 는 실패가 아니라 「F1 을 따름」으로 **건너뜁니다**.
  동선 2 만 다시: `QA_NOTE_URL=$(cat qa/runs/<ID>/note.url) qa/run.sh 1 smoke -g " F2 "`. `-g` 는 「파일 이름 + 제목」에 걸려서 `^F2` 는 아무것도 안 고릅니다.
- 같은 환경에서 `run.sh` 둘은 못 돕니다(`runs/.lock-env-00N`, flock). 다른 환경끼리는 됩니다.
- 끊으려면 그룹째: `kill -TERM -<pgid>`(bash 는 앞에서 도는 자식이 끝날 때까지 덫을 미룹니다). 실행 note 에 `SIGTERM <UTC>` 가 남고 exit 143. 관제 취소는 `취소 · <누구>` 를 먼저 써서 덮이지 않습니다.
- 워치독(하트비트 끊김)은 브라우저로 못 만듭니다. 소리는 영상에 안 담깁니다.

## 하지 말 것

- `./lab down` — 볼륨까지 지웁니다. 다시 돌리려면 `./lab reset N` (seed 는 run.sh 가 합니다).
- 구글 로그인 자동화 — seed 가 대신합니다. 운영 전 Google 로그인은 사람이 손으로 한 번.
- 원인 모를 ERROR·WARN 을 「무해」로 넘기기.

## 채팅 입력 — `fill()` 금지

메시지 편집기는 contenteditable 이고 회의록 칩이 **미리 붙어** 있습니다. `fill()` 은 내용을 통째로 바꿔 칩까지 지웁니다 — 2026-09-23 의 채팅 담당자 fail 이 그것으로 첫 질문부터 `noteIds=[]` 였습니다. 캐럿을 편집기 맨 끝에 직접 두고(`Range` 로 — `click()`+`End` 는 캐럿이 칩에 걸려 글자가 안 들어갔고 칩만 보낸 답이 통과로 읽혔습니다, run 20260923T133810Z) `keyboard.type` 으로 이어 치고, 편집기와 요청 본문 `message` 둘 다에 질문이 있는지 확인하고, 보내기 전에 `[data-scope-chip="note"]` 1개를 확인하고, 요청 본문의 `noteIds` 를 `note("chat", …)` 에 남깁니다(`flow.spec.ts` 의 `ask`).

