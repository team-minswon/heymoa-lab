#!/usr/bin/env bash
# usage: qa/run.sh N <조합|스펙...> [playwright 인자...]   예) qa/run.sh 1 smoke · qa/run.sh 1 tests/flow.spec.ts -g 녹음
#        qa/run.sh --list                                   조합 목록
#        qa/run.sh N <조합> --list                          고를 테스트만 보여 줍니다 (web·잠금·보고서 없이)
# 결과: qa/runs/<ID>/ (영상·trace·html·result.json·logs/) → s3://heymoa-lab-audio/qa/runs/<ID>/
set -uo pipefail
cd "$(dirname "$0")"

# 이름|필요한 세트(sets/<이름>.env, 없으면 비움)|스펙|설명
# 이름|세트|스펙|화면에 보이는 이름|뜻. 이름은 실행 인자·주소·DB 값이라 바꾸지 않습니다.
COMBOS='smoke||tests/flow.spec.ts|기본 흐름|녹음 → 분석 → 요약·할 일 → 채팅 (계정 1)
two-accounts||tests/special.spec.ts|두 계정 충돌|녹음 중 상대가 종료 · 번갈아 녹음 (계정 2)
all||tests/flow.spec.ts tests/special.spec.ts|전체|둘 다
explore||tests/explore.spec.ts|탐색|QA_PATH 를 열어 접근성 트리만 뜹니다 (라벨 찾기)'

# 한 줄에 조합 하나(`이름 보이는이름 — 뜻  [스펙]`) — 관제 화면(platform/server.mjs)이 이 모양으로 읽습니다.
combos() { printf '%s\n' "$COMBOS" | awk -F'|' '{ printf "%-13s %s — %s  [%s]%s\n", $1, $4, $5, $3, ($2 ? " --from " $2 " 환경 필요" : "") }'; }
[ "${1:-}" = --list ] && { combos; exit 0; }

N="${1:?환경 번호 (조합 목록: qa/run.sh --list)}"; shift; ENV=$(printf 'env-%03d' "$N")
[ -f "../envs/$ENV/.env" ] || { echo "✗ $ENV 가 없습니다 (./lab ls)"; exit 1; }

# 첫 인자가 경로·옵션이 아니면 조합 이름입니다. 스펙 경로를 직접 주는 옛 사용법은 그대로 됩니다.
COMBO=""
case "${1:-}" in
  ''|-*|*/*|*.ts) ;;
  *)
    LINE="$(printf '%s\n' "$COMBOS" | awk -F'|' -v n="$1" '$1 == n')"
    [ -n "$LINE" ] || { echo "✗ 모르는 조합: $1"; combos; exit 2; }
    SET="$(printf '%s' "$LINE" | cut -d'|' -f2)"
    SPECS="$(printf '%s' "$LINE" | cut -d'|' -f3)"
    COMBO="$1"
    shift
    # 환경은 바꾸지 않습니다. 세트의 줄이 이 환경 .env(= ./lab show N)에 그대로 있어야 돕니다.
    if [ -n "$SET" ]; then
      MISS="$(grep -vE '^(#|$)' "../sets/$SET.env" | grep -vxFf "../envs/$ENV/.env" || true)"
      [ -z "$MISS" ] || { printf '✗ 이 조합은 ./lab up %s --from %s 로 띄운 환경이 필요합니다. 없는 줄:\n%s\n' "$N" "$SET" "$MISS"; exit 1; }
    fi
    # shellcheck disable=SC2086
    set -- $SPECS "$@" ;;
esac

LIST=0; for a in "$@"; do [ "$a" = --list ] && LIST=1; done
PW=(docker run --rm --ipc=host -v "$PWD:/qa" -w /qa)
IMG=mcr.microsoft.com/playwright:v1.61.1-noble
[ -d node_modules/@playwright/test ] || "${PW[@]}" "$IMG" npm i --silent --no-audit --no-fund
if [ "$LIST" = 1 ]; then
  RUN="$(mktemp -d runs/list-XXXX)"
  "${PW[@]}" -e QA_RUN_DIR="$RUN" "$IMG" npx playwright test --reporter=list "$@"; CODE=$?
  sudo rm -rf "$RUN" 2>/dev/null || rm -rf "$RUN"
  exit "$CODE"
fi

# 같은 환경에서 둘이 돌면 같은 QA 계정으로 서로의 녹음을 건드립니다. 환경마다 하나만.
exec 9>"runs/.lock-$ENV"
flock -n 9 || { echo "✗ $ENV 에서 run.sh 가 이미 돌고 있습니다"; exit 1; }
# seed 토큰은 12시간짜리이고 refresh 쿠키는 없습니다. 만료되면 첫 화면에서 /?session=expired 로 튕깁니다(2026-09-25).
# 남은 시간이 1시간 미만이거나 파일이 없으면 여기서 다시 심습니다 — seed 는 몇 번 돌려도 같습니다.
python3 -c 'import json,base64,sys,time;v=json.load(open(sys.argv[1]))["cookies"][0]["value"].split(".")[1];sys.exit(json.loads(base64.urlsafe_b64decode(v+"=="))["exp"]-time.time()<3600)' "state/$ENV-a.json" 2>/dev/null \
  || ./seed.sh "$N" || { echo "✗ qa/seed.sh $N 실패"; exit 1; }

ORIGIN="$(grep -m1 '^LAB_ORIGIN=' "../envs/$ENV/.env" | cut -d= -f2-)"
[ -n "$ORIGIN" ] || { echo "✗ $ENV 에 공개 주소가 없습니다 (./lab up $N --origin public)"; exit 1; }
ID="$(date -u +%Y%m%dT%H%M%SZ)"; RUN="runs/$ID"
# 관제 DB 에 running 으로 들어갑니다 — 터미널에서 돌려도 관제에 「도는 중」으로 보입니다.
# 지금 배포(dep_…)와 데이터 세대를 이 실행에 묶고 deploy.json 을 남깁니다. 배포가 failed 면 여기서 멈춥니다.
labdb() { command -v node >/dev/null 2>&1 || return 2; node --no-warnings ../platform/labdb.mjs "$@"; }
SPEC_ARGS=(); for a in "$@"; do case "$a" in *.ts) SPEC_ARGS+=("$a") ;; esac; done
# 관제 대기열에서 띄운 것이면 QA_QUEUE_ID 가 있습니다 — 그 줄을 이 RUN ID 로 바꿔 씁니다.
labdb qa-start "$ID" "$N" "$RUN" --combo "$COMBO" --pid $$ ${QA_QUEUE_ID:+--queue "$QA_QUEUE_ID"} ${SPEC_ARGS[@]+"${SPEC_ARGS[@]}"}; DBRC=$?
case "$DBRC" in
  0) trap '[ "${QA_DONE:-0}" = 1 ] || labdb qa-finish "$ID" "$?" "$RUN" >/dev/null' EXIT; trap 'exit 143' TERM INT HUP ;;
  4|5) exit 1 ;;
  *) echo "⚠ 관제 DB 에 이 실행을 못 남깁니다 (labdb exit $DBRC) — 관제 목록에 안 보입니다" ;;
esac
mkdir -p "$RUN/logs"; echo "$ENV" > "$RUN/env"; echo "RUN=$ID"
SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# web 이 죽어 있으면 Cloudflare 502 화면에서 클릭을 15초씩 기다리다 흩어진 실패만 남깁니다(2026-09-23). 먼저 봅니다.
for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/")" = 200 ] && break; sleep 5; done
[ "$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/")" = 200 ] || { echo "✗ $ORIGIN 가 200 이 아닙니다 -- docker logs heymoa-$ENV-web-1 을 보세요"; exit 1; }
"${PW[@]}" \
  -e QA_BASE_URL="$ORIGIN" -e QA_ENV="$ENV" -e QA_PATH="${QA_PATH:-/}" -e QA_NOTE_URL="${QA_NOTE_URL:-}" -e QA_RUN_DIR="$RUN" \
  -e QA_STATE_A="state/$ENV-a.json" -e QA_STATE_B="state/$ENV-b.json" \
  -e QA_FAKE="$(grep -m1 '^LAB_FAKE=' "../envs/$ENV/.env" | cut -d= -f2-)" \
  "$IMG" npx playwright test "$@" 2>&1 | tee "$RUN/stdout.log"
CODE=${PIPESTATUS[0]}
# web(next start)은 요청을 로그하지 않습니다 — 기동 뒤 SSR 오류·console 이 없으면 web.log 는 0줄이 정상입니다.
for s in server ai web; do docker logs --timestamps --since "$SINCE" "heymoa-$ENV-$s-1" > "$RUN/logs/$s.log" 2>&1; done
# 이번 실행이 만든 노트 전부(events.jsonl 의 note) + QA_NOTE_URL 로 DB 판정과 보고서를 붙입니다.
NOTE="$( { [ -n "${QA_NOTE_URL:-}" ] && echo "$QA_NOTE_URL"; grep '"kind":"note"' "$RUN/events.jsonl" 2>/dev/null | python3 -c 'import sys,json;[print(json.loads(l)["url"]) for l in sys.stdin]'; } | sed -E 's#\?.*##; s#.*/##' | awk 'NF && !seen[$0]++' | tr '
' ' ')"
: > "$RUN/db.txt"; for n in $NOTE; do echo "######## $n" >> "$RUN/db.txt"; ./check.sh "$N" "$n" >> "$RUN/db.txt" 2>&1; done
cp audio/lines.txt "$RUN/" 2>/dev/null
# 실시간 전사를 원고와 대조합니다. 대표 동선 노트가 있을 때만 돌고, 기준을 못 넘으면 이 실행을 실패로 올립니다.
python3 transcript_check.py "$N" "$RUN" > "$RUN/transcript.txt" 2>&1 || { [ "$CODE" = 0 ] && CODE=1; }
head -1 "$RUN/transcript.txt"
sudo chown -R "$(id -u):$(id -g)" "$RUN" 2>/dev/null
echo "$CODE" > "$RUN/exit"
labdb qa-finish "$ID" "$CODE" "$RUN" >/dev/null && QA_DONE=1   # checks.json 도 여기서 — 올리기 전에
python3 report.py "$RUN" "$NOTE" >/dev/null && echo "📄 $RUN/report.md"
labdb qa-observe "$ID" "$RUN" >/dev/null   # 관찰(report.py 의 observations.json) — 목록 뱃지
# 보관 규칙(결정사항 「QA 실행 보관」): 영상·trace·html 은 실패·끊김에만. 통과는 그 셋을 안 올리고 여기서 지웁니다 —
# 영상만은 이 조합의 최신 통과라 올립니다(앞 통과의 로컬 영상은 아래 qa-prune 이 지웁니다).
if [ "$CODE" = 0 ]; then
  aws s3 sync --quiet "$RUN" "s3://heymoa-lab-audio/qa/runs/$ID/" --exclude "html/*" --exclude "*trace.zip" \
    && echo "↑ s3://heymoa-lab-audio/qa/runs/$ID/ (통과 — html·trace 는 안 올림)"
  rm -rf "$RUN/html"; find "$RUN/pw" -name trace.zip -delete 2>/dev/null
else
  aws s3 sync --quiet "$RUN" "s3://heymoa-lab-audio/qa/runs/$ID/" && echo "↑ s3://heymoa-lab-audio/qa/runs/$ID/"
fi
labdb qa-prune | tail -1   # 로컬은 최근 N건만 — 나머지는 S3 head-object 로 맞춰 본 뒤 지웁니다
echo "RUN=$ID EXIT=$CODE"
exit "$CODE"
