# qa — 랩 위에서 브라우저로 도는 회귀 시나리오

브라우저(Playwright)는 **박스 안 컨테이너**에서 돌고, 사람처럼 공개 주소(`https://env-00N.realillust.com`)로
들어갑니다. LLM 은 쓰지 않습니다 — 같은 스펙이 매번 같은 판정을 냅니다.
업체(Soniox·pyannote·모델)는 **진짜**입니다(`./lab up … ` 기본값). 요금이 나갑니다.

## 한 번 돌리기

```bash
./lab up 1 server=<40자 SHA> ai=<SHA> web=<SHA> --origin public   # 박스는 server·ai 를 fetch 못 해 SHA 로
qa/run.sh 1 all                  # 조합 이름. 스펙 경로를 직접 줘도 됩니다: qa/run.sh 1 tests/flow.spec.ts -g 녹음
./lab qa run 1 all               # 같은 것을 systemd unit(qa-<ID>)으로 떼어 — SSM 시간 제한에 안 끊깁니다. 결과는 ./lab qa why <ID>
                                 # 매번 seed(QA 계정 A(ADMIN)·B(MEMBER)·워크스페이스·토큰) 뒤 사전 점검 — qa/AGENTS.md
```

| 조합 | 스펙 | 무엇 |
|---|---|---|
| `all` | 아래 넷(도구 뺀 전부, `run.sh` 가 합침) | 전체 — 정기 회귀. 관제 카드 맨 왼쪽 |
| `smoke` | `flow.spec.ts` | 기본 흐름 — 녹음·실시간 정리(F1) · 회의 분석(F2) · 프로젝트 분석(F5) · 채팅 이어받기·대화 흐름(F3·F4) |
| `two-accounts` | `special.spec.ts` | 두 계정 충돌 — 녹음 중엔 아무도 못 끝냄 → 중지 뒤 상대가 종료 · 번갈아 녹음 |
| `delete` | `note-delete.spec.ts` | 노트 삭제 — 분석 전 노트 204 → server·ai·S3 흔적 0 |
| `invite` | `invite.spec.ts` | 초대 — A 가 새 워크스페이스에 B 를 초대 → B 가 알림에서 수락 (업체 비용 0) |
| `explore` | `explore.spec.ts` | 도구 — 라벨 찾기 (`QA_PATH`). 「전체」에 안 듦 |

관제 화면은 한국어 이름(`COMBOS` 넷째 칸)을 `--list` 순서로 보여 줍니다. 인자·주소·DB 에는 왼쪽 이름이 그대로 쓰입니다.

정본은 `run.sh` 맨 위 `COMBOS` 입니다 — `qa/run.sh --list`. 조합에 세트 칸을 채우면 그 세트의 줄이
환경 `.env` 에 그대로 있을 때만 돌고, 아니면 `./lab up N --from <세트>` 로 띄우라고 멈춥니다(환경은 안 바꿉니다).
고를 테스트만 보려면 `qa/run.sh 1 smoke --list` — web·잠금·보고서 없이 끝납니다.
같은 환경에서 둘을 동시에 돌리면 뒤엣것이 멈춥니다(`runs/.lock-env-00N`).

`qa/runs/<RUN ID>/` 에 남고 `s3://heymoa-lab/qa/runs/<RUN ID>/` 로 올라갑니다. 로컬로 받기:

```bash
aws s3 sync s3://heymoa-lab/qa/runs/<RUN ID>/ ~/Desktop/heymoa/lab-evidence/qa-runs/<RUN ID>/ --profile heymoa
```

| 파일 | 무엇 |
|---|---|
| `report.md` | **먼저 이것.** 단계 결과 · DB 판정 · 업체 사용량(시간·토큰·요금) · 세 컨테이너 로그와 브라우저 이벤트를 시각순으로 · 사람이 할 일 |
| `pw/*/video-{A,B}/*.webm` · `av/*.webm` | 계정별 화면 영상(소리 없음) · 끝나면 `mux.mjs` 가 화면 프레임에 서버 소리를 붙인 영상. 프레임(`frames/`)은 영상이 나오면 지웁니다 |
| `pw/*/trace.zip` | `npx playwright show-trace` — 단계별 화면·네트워크·콘솔을 되감기 |
| `html/` | Playwright 보고서 |
| `steps/<단계 id>-*.png·aria.yml` | 단계마다 화면과 접근성 트리(`F1.4-녹음중.png`). 실패 순간은 `steps/<테스트 id>-실패-<A\|B>.png` |
| `db.txt` · `logs/` · `events.jsonl` | 판정 원자료 |
| `*-post.json` · `*-get.json` | 종료 POST 응답 원문과 직후 GET — 「응답 = 갱신된 값」 |

## 시나리오

**기본** `tests/flow.spec.ts` — 매번 돌립니다.
1. 프로젝트·노트·참여자(추가→빼기→다시 추가)·녹음 시작(원고 마지막 어절까지)·중지·재개·중지 뒤 종료 (약 3분). 녹음 도중 같은 노트를 두 번째 탭으로 늦게 열어 새 전사 줄이 오는지(F1.9), 녹음 중 실시간 정리 후보가 서고 같은 내용이 두 번 열리지 않으며 「타임라인」 탭 수가 원장과 같은지(F1.10)
2. 화자 분리 → 분석(F2.3) → 검토본에 결정·할 일·이슈 · 질문이 있고 할 일 담당이 참여자 이름·오류 알림 없음(F2.9) → 요약 수정 → 검토 완료 → **이번 회의 프로젝트의** 할 일(담당 이름)·수정·완료·다시 열기 → 채팅 질의·연속 질의·새 대화 (분석 대기 포함 5~10분)
3. 채팅 이어받기(F3) — 긴 답이 흐르는 도중 탭을 닫았다 다시 열면 재질문 없이 그 턴을 cursor 뒤부터 이어 받는가. 답이 닫기 전에(F3.2) 또는 다시 연 GET /messages 가 이미 굳은 답을 받으면(F3.4) 「긴 답 아님」으로 건너뜁니다
   2만 다시: `QA_NOTE_URL=$(cat qa/runs/<ID>/note.url) qa/run.sh 1 smoke -g " F2 "` (이미 확정이면 검토를 건너뜁니다)
   동선 2 는 **같은 실행**의 `note.url` 만 씁니다 — 동선 1 이 회의를 끝내지 못했으면 「F1 을 따름」으로 건너뜁니다.
4. 프로젝트 분석(F5) — 검토 완료(F2.5) 뒤 개념 요약이 확정 판으로 끝나고(F5.1, 실패·요약 불가가 아님), 지금 판이 `SUCCEEDED`·낡지 않음이며 회의 낱말(출시·결제·알림)을 담는가(F5.2). web 에 화면이 없어 server internal API 로 봅니다. 회의 종료 → 분석 끝, 검토 완료 → 개념 요약 끝의 걸린 시간은 events 의 `analysis-time`·`project-summary-time`

**특수** `tests/special.spec.ts` — 두 계정이 같은 회의를 만집니다.
- A 녹음 중엔 B 의 「회의 종료」가 잠기고(툴팁) API 도 409 `MEETING_RECORDING` → A 중지 → B 종료. A 세션은 중지로 닫힘(`COMPLETED`·`end_reason` 없음·seal `COMPLETE`·오디오 정산), 두 화면에 「기록이 끝까지 저장되지 못했습니다」 없음 (APP-694·695)
- A·B 교대 — A 녹음 중 B 시작 불가 → A 중지 → B 재개 → B 중지 → A 종료. 상대 화면이 새로고침 없이 따라오는가
- 둘 다 참여자 셋(박지훈·이서연·김민수)으로 만들고, 끝에 화자 분리가 화자 셋으로 나오는지 보고 셋을 붙입니다(S1.7·S4.6, `db-diarization`)
- 판정은 DB(`check.sh` 의 `CHECK db-*`)와 화면 둘입니다. S1 은 B 가 녹음 중에 못 끝내는지, 종료 뒤 A 에 「네트워크가 불안정」 알림이 없고 오디오 프레임이 멈췄는지, S4.2 는 B 가 A 녹음 중에 시작하지 못하는지

**노트 삭제** `tests/note-delete.spec.ts` — 조합 `delete`. APP-711.
- D1 녹음·중지만 한(분석 요청 없는) 노트를 `DELETE /v1/notes/{id}` → 204. 흔적 0(server 표 · ai 표 · S3 `notes/{id}/`)은 화면이 못 보므로 `db-deleted:D1` 이 봅니다 — 아웃박스 → 진짜 큐 → ai 정리와 진짜 S3 삭제를 한 번에 지나는 길
- 분석 끝난 노트의 409 `NOTE_ANALYZED`(옛 D2)는 server `DeleteNoteServiceIT` 가 지켜서 뺐습니다

**초대** `tests/invite.spec.ts` — 조합 `invite`(「전체」에도 듦). 업체를 안 부릅니다(비용 0).
- I1.1 A 가 「워크스페이스 전환 → 새 워크스페이스」로 `QA 초대 <시각>` 을 만듭니다(매번 새것 — seed 가 지우지 않아도 됩니다)
- I1.2 설정 → 멤버에서 기존 사용자 B(`qa-b@lab.invalid`)를 초대, I1.4 B 가 알림 벨에서 그 워크스페이스의 초대를 수락, I1.5 A 의 멤버 목록에 이서연
- I1.6 초대 워크스페이스가 쌓여도 첫 화면은 W001 — A·B 모두 마지막 워크스페이스 기억(localStorage)을 지우고 `/` 의 「대시보드로 이동」이 `/w/0QA000000W001`
- I1.3 메일은 발송을 켠 env 에서만(`./lab set N INVITATION_EMAIL_ENABLED=true` → `./lab restart N`). 받는 곳은 SES 대역(MiniStack) — B 앞으로 한 통 · 제목에 이번 워크스페이스 · 링크 origin = 공개 주소 · 메일 속 토큰이 살아 있음(web 은 SPA 라 /invite 는 늘 200 — 대신 A 로 `accept-by-token` 을 불러 403 `INVITATION_EMAIL_MISMATCH`, 없는 토큰은 404. 아무것도 안 바뀝니다). `mail.json` 에는 id·to·subject·host 만, 토큰 링크는 안 남깁니다. 꺼져 있으면 「발송 꺼짐」으로 건너뜁니다
- 새 사용자 초대·메일 링크로 수락은 Google OAuth 가 필요해 하지 않습니다(B 로 링크를 열면 web 이 바로 수락해 버려 인앱 수락을 못 봅니다). A·B 영상이 둘 다 남아 동시 보기로 봅니다

새 특수 시나리오는 `special.spec.ts` 에 `test(...)` 하나를 더합니다. `newMeeting(a, 이름)` 이 프로젝트·노트·B 참여까지 만들어 줍니다.
라벨을 모를 때: `QA_PATH=/w/0QA000000W001 qa/run.sh 1 tests/explore.spec.ts` → `explore.aria.yml`.

## 판정 원칙

- **화면이 아니라 DB 로 판정합니다** (`qa/check.sh N 노트ID 테스트ID` → 끝의 `CHECK <이름>:<테스트> pass|fail|skip`, 뜻은 qa/AGENTS.md 「흐름 밖의 판정」). 실행마다 `db-drain`(끝낸 회의 = 분석 종결 · 회의 분석 큐·DLQ 0 · 밀린 아웃박스 0) 한 줄이 더 붙습니다. 화면에서는 상대 동작이 실시간으로 보이는지만.
- 대기값은 `tests/kit.ts` 의 `WAIT` 한 곳에 출처와 함께 둡니다. 실측은 events 의 `wait` 줄, 다시 잴 때는 `./lab db show <단계>` 의 초 칸.
- **업체 판단(화자 수·요약 품질·담당이 화자 라벨로 남음·마지막 어절 전사)은 `expect.soft` 에 `[업체]` 머리** — 테스트를 멈추지 않고 보고서에 ❌ 로 남깁니다. 입력 확인은 `[입력]`.
- 로그 수준은 줄 머리 토큰만 셉니다. `error_type=none` 을 오류로 세지 않습니다.
- 토큰은 서버가 **실제로 받은** `ACCESS_TOKEN_SECRET` 으로 서명합니다(`seed.sh`).

## 사람이 할 일 (report.md 끝에 실행마다 다시 적힙니다)

영상 훑기 · trace 로 실패 지점 · 요약·할 일이 원고와 맞는지 · 화자 셋으로 갈렸는지 · 채팅 답이 사실·맥락에 맞는지 ·
**운영 전 Google 로그인은 손으로 한 번** · 원인 모를 ERROR·WARN 은 「무해」로 넘기지 말 것.

## 못 하는 것

- `logs/web.log` 가 0줄인 것은 정상입니다 — web 은 `next start` 라 요청을 로그하지 않고, 기동 로그는 `--since` 앞입니다. SSR 오류·console 만 남습니다.
- 워치독(하트비트 끊김)은 브라우저로 못 만듭니다 — 끊으면 `CLIENT_DISCONNECTED` 가 먼저 옵니다. server IT 의 몫.
- Playwright 영상에는 소리가 안 담깁니다 — 소리는 서버가 받은 녹음을 `mux.mjs` 가 붙입니다(관제 영상 아래 소리·Soniox 전사·Soniox 화자·pyannote 줄).
