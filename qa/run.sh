#!/usr/bin/env bash
# usage: qa/run.sh N [playwright 인자...]   예) qa/run.sh 1 tests/flow.spec.ts -g 녹음
# 결과: qa/runs/<시각>/ (영상·trace·html·result.json·logs/) → s3://heymoa-lab-audio/qa/runs/<시각>/
set -uo pipefail
cd "$(dirname "$0")"
N="${1:?환경 번호}"; shift; ENV=$(printf 'env-%03d' "$N")
ORIGIN="$(grep -m1 '^LAB_ORIGIN=' "../envs/$ENV/.env" | cut -d= -f2-)"
[ -n "$ORIGIN" ] || { echo "✗ $ENV 에 공개 주소가 없습니다 (./lab up $N --origin public)"; exit 1; }
ID="$(date -u +%Y%m%dT%H%M%SZ)"; RUN="runs/$ID"; mkdir -p "$RUN/logs"
SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
[ -d node_modules/@playwright/test ] || docker run --rm -v "$PWD:/qa" -w /qa mcr.microsoft.com/playwright:v1.61.1-noble npm i --silent --no-audit --no-fund
# web 이 죽어 있으면 Cloudflare 502 화면에서 클릭을 15초씩 기다리다 흩어진 실패만 남깁니다(2026-09-23). 먼저 봅니다.
for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/")" = 200 ] && break; sleep 5; done
[ "$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/")" = 200 ] || { echo "✗ $ORIGIN 가 200 이 아닙니다 -- docker logs heymoa-env-00$ENV-web-1 을 보세요"; exit 1; }
docker run --rm --ipc=host -v "$PWD:/qa" -w /qa \
  -e QA_BASE_URL="$ORIGIN" -e QA_ENV="$ENV" -e QA_PATH="${QA_PATH:-/}" -e QA_NOTE_URL="${QA_NOTE_URL:-}" -e QA_RUN_DIR="$RUN" \
  -e QA_STATE_A="state/$ENV-a.json" -e QA_STATE_B="state/$ENV-b.json" \
  mcr.microsoft.com/playwright:v1.61.1-noble npx playwright test "$@" 2>&1 | tee "$RUN/stdout.log"
CODE=${PIPESTATUS[0]}
for s in server ai web; do docker logs --timestamps --since "$SINCE" "heymoa-$ENV-$s-1" > "$RUN/logs/$s.log" 2>&1; done
# 이번 실행이 만든 노트 전부(events.jsonl 의 note) + QA_NOTE_URL 로 DB 판정과 보고서를 붙입니다.
NOTE="$( { [ -n "${QA_NOTE_URL:-}" ] && echo "$QA_NOTE_URL"; grep '"kind":"note"' "$RUN/events.jsonl" 2>/dev/null | python3 -c 'import sys,json;[print(json.loads(l)["url"]) for l in sys.stdin]'; } | sed -E 's#\?.*##; s#.*/##' | awk 'NF && !seen[$0]++' | tr '
' ' ')"
: > "$RUN/db.txt"; for n in $NOTE; do echo "######## $n" >> "$RUN/db.txt"; ./check.sh "$N" "$n" >> "$RUN/db.txt" 2>&1; done
cp audio/lines.txt "$RUN/" 2>/dev/null
sudo chown -R "$(id -u):$(id -g)" "$RUN" 2>/dev/null
echo "$CODE" > "$RUN/exit"
python3 report.py "$RUN" "$NOTE" >/dev/null && echo "📄 $RUN/report.md"
aws s3 sync --quiet "$RUN" "s3://heymoa-lab-audio/qa/runs/$ID/" && echo "↑ s3://heymoa-lab-audio/qa/runs/$ID/"
echo "RUN=$ID EXIT=$CODE"
exit "$CODE"
