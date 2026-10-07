#!/usr/bin/env bash
# usage: qa/run.sh N <조합|스펙...> [playwright 인자...]   예) qa/run.sh 1 smoke · qa/run.sh 1 tests/flow.spec.ts -g 녹음
#        qa/run.sh --list                                   조합 목록
#        qa/run.sh N <조합> --list                          고를 테스트만 보여 줍니다 (web·잠금·보고서 없이)
# 결과: qa/runs/<ID>/ (영상·trace·html·result.json·logs/) → s3://heymoa-lab/qa/runs/<ID>/
set -uo pipefail
cd "$(dirname "$0")"

# 이름|세트(sets/<이름>.env, 없으면 비움)|스펙|화면에 보이는 이름|뜻. 이름은 실행 인자·주소·DB 값이라 바꾸지 않습니다.
# 순서가 --list·관제 조합 카드의 순서입니다. all 의 스펙은 아래에서 채웁니다.
COMBOS='all|||전체|정기 회귀 전부 · 도구(explore)를 뺀 모든 조합의 스펙
smoke||tests/flow.spec.ts|기본 흐름|녹음·실시간 정리 → 회의 분석 → 요약·할 일 → 프로젝트 분석 → 채팅 (계정 1)
two-accounts||tests/special.spec.ts|두 계정 충돌|녹음 중엔 아무도 못 끝냄 → 중지 뒤 상대가 종료 · 번갈아 녹음 (계정 2)
delete||tests/note-delete.spec.ts|노트 삭제|분석 전 노트 삭제 204 → server·ai·S3 흔적 0 (계정 1)
invite||tests/invite.spec.ts|초대|A 가 새 워크스페이스에 B 를 초대 → B 가 알림에서 수락 (계정 2)
explore||tests/explore.spec.ts|탐색|QA_PATH 를 열어 접근성 트리만 뜹니다 (라벨 찾기)'
# 「전체」 = 도구가 아닌 조합의 스펙 합집합. 손으로 적지 않아 조합을 더하고 빼도 어긋나지 않습니다.
TOOLS=" explore "
ALL="$(printf '%s\n' "$COMBOS" | awk -F'|' -v t="$TOOLS" '$1 != "all" && !index(t, " " $1 " ") {print $3}' | tr ' ' '\n' | sort -u | paste -sd' ' -)"
COMBOS="$(printf '%s\n' "$COMBOS" | awk -F'|' -v OFS='|' -v s="$ALL" '$1 == "all" {$3 = s} 1')"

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
ORIGIN="$(grep -m1 '^LAB_ORIGIN=' "../envs/$ENV/.env" | cut -d= -f2-)"
[ -n "$ORIGIN" ] || { echo "✗ $ENV 에 공개 주소가 없습니다 (./lab up $N --origin public)"; exit 1; }
ID="${QA_ID:-$(date -u +%Y%m%dT%H%M%SZ)}"; RUN="runs/$ID"   # QA_ID: ./lab qa run 이 unit 이름과 맞춤
# 테스트가 쓸 state. 서명을 망가뜨린 사본을 넘기면 토큰 실패를 돈 들이지 않고 재현합니다(pf:token 이 막음).
QA_STATE_A="${QA_STATE_A:-state/$ENV-a.json}"; QA_STATE_B="${QA_STATE_B:-state/$ENV-b.json}"
export QA_STATE_A QA_STATE_B
# 관제 DB 에 running 으로 들어갑니다 — 터미널에서 돌려도 관제에 「도는 중」으로 보입니다.
# 지금 배포(dep_…)와 데이터 세대를 이 실행에 묶고 deploy.json 을 남깁니다. 실패 배포여도 행을 만들고, 막는 것은 아래 preflight 입니다.
labdb() { command -v node >/dev/null 2>&1 || return 2; node --no-warnings ../platform/labdb.mjs "$@"; }
# 초대 메일(I1.3)은 도는 server 가 실제로 받은 값으로 가릅니다 — .env 가 아니라. 켜짐 판정은 배포 가드와 한 곳(sesViolations:
# INVITATION_EMAIL_ENABLED 만이 아니라 JAVA_OPTS 류의 -Dinvitation.email.enabled=true 도).
QA_MAIL="$(labdb ses-guard "$N" 2>/dev/null)"; export QA_MAIL
SPEC_ARGS=(); for a in "$@"; do case "$a" in *.ts) SPEC_ARGS+=("$a") ;; esac; done
# 관제 대기열에서 띄운 것이면 QA_QUEUE_ID 가 있습니다 — 그 줄을 이 RUN ID 로 바꿔 씁니다.
labdb qa-start "$ID" "$N" "$RUN" --combo "$COMBO" --pid $$ ${QA_QUEUE_ID:+--queue "$QA_QUEUE_ID"} ${SPEC_ARGS[@]+"${SPEC_ARGS[@]}"} >/dev/null; DBRC=$?
case "$DBRC" in
  0) ;;
  5) exit 1 ;;   # 대기열에서 취소됨 — 행이 없습니다
  *) echo "⚠ 관제 DB 에 이 실행을 못 남깁니다 (labdb exit $DBRC) — 관제 목록에 안 보입니다" ;;
esac
mkdir -p "$RUN/logs"; echo "$ENV" > "$RUN/env"
SINCE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
./check.sh "$N" --drain0 > "$RUN/drain0.txt" 2>/dev/null   # 앞 판 잔여 — db-drain 이 이번 판 몫만 보게

# 뒤처리는 여기 하나 — 통과·실패·막힘·끊김 모두 EXIT 덫으로 옵니다.
# 끊긴 실행(128 이상)과 사전 점검에서 막힌 실행은 DB 판정·전사 대조를 돌리지 않습니다 — 그 판정은 원인과 무관한 빨강입니다.
finish() {
  local rc=$?
  trap - EXIT TERM INT HUP
  CODE="${CODE:-$rc}"
  # web(next start)은 요청을 로그하지 않습니다 — 기동 뒤 SSR 오류·console 이 없으면 web.log 는 0줄이 정상입니다.
  for s in server ai web; do docker logs --timestamps --since "$SINCE" "heymoa-$ENV-$s-1" > "$RUN/logs/$s.log" 2>&1; done
  # 이번 실행이 만든 노트 전부(events.jsonl 의 note, 그 줄의 test) + QA_NOTE_URL(F1 의 노트)로 DB 판정과 보고서를 붙입니다.
  # 한 줄에 「노트 테스트 [F2.6 이 고친 할 일 id]」 — check.sh 가 테스트 id 로 CHECK 판정을 고릅니다.
  PAIRS="$(python3 - "$RUN/events.jsonl" "${QA_NOTE_URL:-}" <<'PY'
import json, re, sys
ev = []
try:
    ev = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
except OSError:
    pass
nid = lambda u: re.sub(r"\?.*", "", u).rsplit("/", 1)[-1]
edited = next((e["edited"]["id"] for e in reversed(ev) if e.get("kind") == "tasks" and e.get("edited")), "")
out = ([(nid(sys.argv[2]), "F1")] if sys.argv[2] else []) + [(nid(e["url"]), e.get("test") or "F1") for e in ev if e.get("kind") == "note" and e.get("url")]
for n, t in dict(out).items():
    print(n, t, edited if t == "F1" else "")
PY
)"
  NOTE="$(printf '%s\n' "$PAIRS" | awk 'NF {printf "%s ", $1}')"
  : > "$RUN/db.txt"
  # LLM 업체(OpenRouter) 잔액 — report.py 의 infra/vendor-credit 근거. 키는 컨테이너 밖으로 안 나오고 숫자만 남습니다.
  docker exec "heymoa-$ENV-ai-1" python3 -c 'import json,os,time,urllib.request as u
r=u.Request(os.environ["GATEWAY_BASE_URL"].rstrip("/")+"/credits",headers={"Authorization":"Bearer "+os.environ["LLM_API_KEY"]})
d=json.load(u.urlopen(r,timeout=10))["data"];print(json.dumps({"openrouter":{"total_credits":d["total_credits"],"total_usage":d["total_usage"],"at":time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())}}))' \
    > "$RUN/vendor.json" 2>/dev/null || rm -f "$RUN/vendor.json"
  cp audio/lines-v2.txt "$RUN/lines.txt" 2>/dev/null
  if [ "$CODE" -lt 128 ] && [ "${BLOCKED:-0}" = 0 ]; then
    while read -r n t k; do
      [ -n "$n" ] || continue; echo "######## $n" >> "$RUN/db.txt"
      c0="$(grep -c '^CHECK ' "$RUN/db.txt")"; ./check.sh "$N" "$n" "$t" $k >> "$RUN/db.txt" 2>&1; rc=$?; c1="$(grep -c '^CHECK ' "$RUN/db.txt")"
      # 판정 줄이 안 나왔으면(psql 오류·report.py checks 예외·컨테이너 이름) 조용한 통과가 아니라 fail 한 줄입니다.
      [ "$rc" = 0 ] && [ "$c1" -gt "$c0" ] || echo "CHECK check-sh:$t fail check.sh exit $rc · CHECK 줄 $((c1 - c0))" >> "$RUN/db.txt"
    done <<< "$PAIRS"
    # APP-760: 이 실행에서 끝낸 회의가 모두 분석 종결까지 갔고 회의 분석 큐·DLQ·밀린 아웃박스가 비었나 — 실행마다 한 줄(db-drain).
    echo "######## drain" >> "$RUN/db.txt"
    QA_DRAIN0="$RUN/drain0.txt" ./check.sh "$N" --drain $NOTE >> "$RUN/db.txt" 2>&1; rc=$?
    grep -q '^CHECK db-drain ' "$RUN/db.txt" || echo "CHECK db-drain fail check.sh --drain exit $rc · 판정 줄 없음" >> "$RUN/db.txt"
    # DB 판정(CHECK) 이 하나라도 fail 이면 실행 실패입니다.
    # 초대 메일: server 가 「발송 완료」라 한 수가 ministack 이 받은 수보다 많으면 어딘가 딴 데로 나간 것입니다(L-158).
    # 메일 note 가 아니라 「발송 켜짐 + 초대를 만듦」으로 겁니다 — 딴 데로 샌 경우엔 ministack 이 0 이라 I1.3 이 note 전에 시간 초과로 끝납니다.
    if [ "$QA_MAIL" = true ] && grep -q '"kind":"invite"' "$RUN/events.jsonl" 2>/dev/null; then
      sent="$(grep -c '초대 이메일 발송 완료' "$RUN/logs/server.log")"
      got="$(docker exec "heymoa-$ENV-ministack-1" python3 -c 'import json,sys,urllib.request as u; m=json.load(u.urlopen("http://localhost:4566/_ministack/ses/messages"))["messages"]; print(sum(1 for v in m.values() for x in v if x["Timestamp"] >= float(sys.argv[1])))' "$(date -d "$SINCE" +%s)" 2>/dev/null)"
      [ -n "$got" ] && [ "$sent" -le "$got" ] && v=pass || v=fail
      echo "CHECK mail:I1 $v server 발송 완료 $sent · ministack ${got:-못 읽음}" >> "$RUN/db.txt"
    fi
    grep -q '^CHECK [^ ]* fail' "$RUN/db.txt" && [ "$CODE" = 0 ] && CODE=1
    # 실시간 전사를 원고와 대조합니다. 대표 동선 노트가 있을 때만 돌고, 기준을 못 넘으면 이 실행을 실패로 올립니다.
    python3 transcript_check.py "$N" "$RUN" > "$RUN/transcript.txt" 2>&1 || { [ "$CODE" = 0 ] && CODE=1; }
    head -1 "$RUN/transcript.txt"
  fi
  sudo chown -R "$(id -u):$(id -g)" "$RUN" 2>/dev/null
  echo "$CODE" > "$RUN/exit"
  labdb qa-finish "$ID" "$CODE" "$RUN" >/dev/null   # 판정(qa_checks·checks.json)을 만듭니다 — 분류·보고서보다 먼저
  # 소리·전사·화자 자료를 sound.json 으로 떠 둡니다(S3 로 같이 올라감) — env 를 새로 띄우면 DB 가 비어 보기 화면의 줄이 사라집니다.
  curl -fsS -o /dev/null -H "cf-access-authenticated-user-email: run.sh@local" "http://127.0.0.1:${LAB_PORT:-7070}/api/qa/run/$ID/sound" || true
  # 화면 프레임(kit.watch) + 서버 소리 → 영상 옆 <이름>.mp4 (소리 있음). 이미지는 없을 때 한 번 짓습니다(mux/Dockerfile).
  if [ -d "$RUN/frames" ]; then
    docker image inspect heymoa-lab/qa-mux >/dev/null 2>&1 || docker build -q -t heymoa-lab/qa-mux mux >/dev/null
    docker run --rm --network host -e LAB_PORT -v "$PWD:/qa" -w /qa heymoa-lab/qa-mux nice -n 10 node mux.mjs "$RUN" "$ID" > "$RUN/mux.log" 2>&1; MUX=$?
    sudo chown -R "$(id -u):$(id -g)" "$RUN" 2>/dev/null
    # 프레임은 한 실행에 150–300MB 라 디스크를 채웠습니다. 영상이 나왔을 때만 지웁니다.
    [ "$MUX" = 0 ] && [ -n "$(ls -A "$RUN/av" 2>/dev/null)" ] && rm -rf "$RUN/frames"
  fi
  python3 report.py "$RUN" "$NOTE" >/dev/null && echo "📄 $RUN/report.md"
  labdb qa-observe "$ID" "$RUN" >/dev/null   # 관찰·분류(report.py 의 observations.json·digest.json) → 목록 뱃지·원인 칸·qa_runs.digest
  # 통과는 같은 제품에서 테스트만 달랐던 앞 실패를 test/fixed 로 다시 씁니다(20260925T152222Z).
  [ "$CODE" = 0 ] && { python3 report.py reclassify --after "$ID" >/dev/null || true; }
  # 보관 규칙(결정사항 「QA 실행 보관」): 영상·trace·html 은 실패·끊김에만. 통과는 그 셋을 안 올리고 여기서 지웁니다 —
  # 영상만은 이 조합의 최신 통과라 올립니다(앞 통과의 로컬 영상은 아래 qa-prune 이 지웁니다).
  if [ "$CODE" = 0 ]; then
    aws s3 sync --quiet "$RUN" "s3://heymoa-lab/qa/runs/$ID/" --exclude "html/*" --exclude "*trace.zip" --exclude "frames/*" \
      && echo "↑ s3://heymoa-lab/qa/runs/$ID/ (통과 — html·trace 는 안 올림)"
    rm -rf "$RUN/html"; find "$RUN/pw" -name trace.zip -delete 2>/dev/null
  else
    aws s3 sync --quiet "$RUN" "s3://heymoa-lab/qa/runs/$ID/" --exclude "frames/*" && echo "↑ s3://heymoa-lab/qa/runs/$ID/"
  fi
  labdb qa-prune | tail -1   # 로컬은 최근 N건만 — 나머지는 S3 head-object 로 맞춰 본 뒤 지웁니다
  grep -E '^ +[0-9]+ (passed|failed|flaky|skipped|did not run|interrupted)' "$RUN/stdout.log" 2>/dev/null
  head -c 2560 "$RUN/digest.md" 2>/dev/null   # 실행 요약(2.5KB 이하) — 에이전트가 run.sh 를 직접 돌려도 여기서 원인까지
  echo "./lab qa why $ID"
  echo "RUN=$ID EXIT=$CODE"
  exit "$CODE"
}
# 끊김: 시각을 먼저 잡고 사유를 남긴 뒤 128+신호로 나갑니다. bash 는 앞에서 도는 자식이 끝날 때까지 덫을 미루므로
# 손으로 끊을 때도 그룹째 칩니다: kill -TERM -<pgid>. 관제 취소는 kill 전에 「취소 · 누구」를 써 두어 이것이 덮지 않습니다.
on_signal() { local t; t="$(date -u +%Y-%m-%dT%H:%M:%SZ)"; labdb qa-note "$ID" "SIG$1 $t" >/dev/null 2>&1; CODE=$2; exit "$2"; }
trap finish EXIT; trap 'on_signal TERM 143' TERM; trap 'on_signal INT 130' INT; trap 'on_signal HUP 129' HUP
echo "RUN=$ID"; echo "tail -f qa/$RUN/stdout.log"

# 매번 심습니다(몇 번 돌려도 같습니다). 실패 여부는 pf:seed, 토큰이 먹는지는 pf:token 이 봅니다.
./seed.sh "$N" > "$RUN/seed.log" 2>&1; SEED=$?
PF="$(labdb preflight "$N" "$RUN" --seed-exit "$SEED")" || { BLOCKED=1; printf '%s\n' "$PF" | grep '^✗'; exit 1; }
# Playwright 출력은 stdout.log 로만 — 화면(SSM 은 앞 24,000자만)에는 RUN= 과 끝의 요약만 남깁니다.
"${PW[@]}" \
  -e QA_BASE_URL="$ORIGIN" -e QA_ENV="$ENV" -e QA_PATH="${QA_PATH:-/}" -e QA_NOTE_URL="${QA_NOTE_URL:-}" -e QA_RUN_DIR="$RUN" \
  -e QA_STATE_A -e QA_STATE_B -e QA_MAIL --network "heymoa-${ENV}_default" \
  "$IMG" npx playwright test "$@" > "$RUN/stdout.log" 2>&1
CODE=$?
exit "$CODE"
