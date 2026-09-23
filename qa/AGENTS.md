# qa — 에이전트가 처음 읽는 곳

**LLM 이 클릭하지 않습니다.** Playwright 가 스펙(`tests/*.spec.ts`)에 적힌 순서대로 박스 안
컨테이너에서 공개 주소(`https://env-00N.realillust.com`)로 들어가 실행합니다. 판정은
`expect`(화면) · DB(`check.sh`) · 컨테이너 로그입니다. 업체 판단(화자 수·요약 품질)은 `expect.soft`.
업체는 진짜라 요금이 나갑니다. 설명의 정본은 [README.md](README.md) 입니다.

## 흐름

```bash
./lab up 1 server=<40자 SHA> ai=<40자 SHA> web=<40자 SHA> --origin public   # 저장소 루트에서
qa/seed.sh 1                  # QA 계정 A·B + 워크스페이스 + 토큰(12시간). `./lab reset` 뒤나 12시간이 지나면 다시
qa/run.sh 1 smoke             # 조합 이름 또는 스펙 경로
```

결과는 `qa/runs/<ID>/` → `s3://heymoa-lab-audio/qa/runs/<ID>/` 로 올라가고, 로컬(맥)에서 받습니다:

```bash
aws s3 sync s3://heymoa-lab-audio/qa/runs/<ID>/ ~/Desktop/heymoa/lab-evidence/qa-runs/<ID>/ --profile heymoa
```

## 조합

정본은 `run.sh` 맨 위 `COMBOS` — `qa/run.sh --list`. 고를 테스트만 보기: `qa/run.sh 1 <조합> --list`.

| 조합 | 무엇 |
|---|---|
| `smoke` | 대표 동선 1·2 (`flow.spec.ts`) |
| `two-accounts` | 두 계정 S1·S4 (`special.spec.ts`) |
| `all` | 위 둘 |
| `explore` | `QA_PATH` 를 열어 접근성 트리만 (라벨 찾기) |

세트가 필요한 조합은 환경을 바꾸지 않고, 환경 `.env` 에 세트의 줄이 없으면 `./lab up N --from <세트>` 로 띄우라며 멈춥니다.
지금 세트가 필요한 조합은 없습니다 — `sets/화자분리-실패.env`(`PYANNOTE_MODE=status_only`)를 쓰는 스펙이 아직 없고,
그 노브는 `--fake pyannote` 와 함께여야 먹습니다.

## 결과를 읽는 순서

1. `report.md` — 단계 결과 · DB 판정 · 로그와 브라우저 이벤트 시각순 · 사람이 할 일
2. `db.txt` — 노트마다 `check.sh` 원문
3. `logs/{server,ai,web}.log` · `events.jsonl` — `web.log` 0줄은 정상(`next start` 는 요청을 안 찍습니다)
4. `pw/<테스트>/video-{A,B}/*.webm` · `trace.zip`(`npx playwright show-trace`) · `steps/`

## 함정

- 동선 2 는 **같은 실행**의 `runs/<ID>/note.url` 만 씁니다. 동선 1 이 노트를 못 만들면 바로 실패합니다.
  동선 2 만 다시: `QA_NOTE_URL=$(cat qa/runs/<ID>/note.url) qa/run.sh 1 smoke -g "동선 2"`.
- 같은 환경에서 `run.sh` 둘은 못 돕니다(`runs/.lock-env-00N`, flock). 다른 환경끼리는 됩니다.
- web 이 200 이 아니면 5분 기다리다 멈춥니다 — `docker logs heymoa-env-00N-web-1`.
- 워치독(하트비트 끊김)은 브라우저로 못 만듭니다. 소리는 영상에 안 담깁니다.

## 하지 말 것

- `./lab down` — 볼륨까지 지웁니다. 다시 돌리려면 `./lab reset N` 후 `qa/seed.sh N`.
- 구글 로그인 자동화 — seed 가 대신합니다. 운영 전 Google 로그인은 사람이 손으로 한 번.
- 원인 모를 ERROR·WARN 을 「무해」로 넘기기.
