#!/usr/bin/env bash
# 랩이 운영을 건드릴 수 있는 길이 **여전히 막혀 있나.**
#
# 이 파일이 있는 이유는 하나입니다 — 막은 것은 한 번이고, **풀리는 것은 언제든지**입니다.
# 설정 한 줄, 이미지 한 번, 환경변수 하나면 도로 열립니다. 그리고 열린 것을 알아채는
# 방법이 지금 없습니다. 열려 있을 때 나는 일은 전부 **되돌릴 수 없는 것**들입니다.
#
# 🔴 **설정 파일을 읽지 않습니다.** 돌고 있는 컨테이너에 직접 묻습니다 —
#    compose.yml 이 맞아도 `lab set` 한 줄이 덮었을 수 있고, 우리가 보려는 것은
#    「무엇을 적었나」가 아니라 「지금 무엇이 도는가」입니다.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SLOT="${1:-}"
[ -n "$SLOT" ] || { echo "쓰는 법: ./safety.sh <환경 번호>" >&2; exit 2; }

PROJ="heymoa-env-$(printf '%03d' "$SLOT")"
ENVF="$HERE/envs/env-$(printf '%03d' "$SLOT")/.env"
[ -f "$ENVF" ] || { echo "그런 환경이 없습니다: $SLOT" >&2; exit 2; }

dc() { docker compose -p "$PROJ" --env-file "$ENVF" -f "$HERE/compose.yml" "$@"; }

# 🔴 **「못 읽었다」와 「비어 있다」를 섞으면 안 됩니다.**
#    기동 중이라 못 읽은 것을 「막혀 있다」로 답한 적이 있습니다 — 검사가 안전하다고
#    말하는데 실제로는 아무것도 안 본 상태였습니다. 못 읽으면 **점검을 멈춥니다.**
# 🔴 **`.State.Running` 만 보면 안 됩니다.** 재시작 루프인 컨테이너는 죽고 뜨는 사이에도
#    `Running=true` 입니다 -- `.State.Status` 는 `restarting` 이고요. 그래서 이 함수가
#    「돌고 있다」고 답했고, 아래 `envof` 의 exec 는 실패해서 **빈 값**을 냈고,
#    빈 값을 「안전」으로 읽는 검사(③⑥)가 **초록**이 됐습니다.
#    2026-09-15 실측: ai 를 재시작 루프(8회)에 넣었는데 「✓ ai 바깥 쓰기 막힘」이 나왔습니다.
#    **이 자리는 예전에 한 번 고쳤던 곳입니다** -- 그때 UNREAD 를 넣었는데, 그 UNREAD 로
#    가는 길이 막혀 있었습니다. 고친 것이 고쳐졌는지까지 봐야 합니다.
running() {
  local id; id="$(dc ps -q "$1" 2>/dev/null)"
  [ -n "$id" ] || return 1
  [ "$(docker inspect -f '{{.State.Status}}' "$id" 2>/dev/null)" = "running" ]
}

UNREAD="␀"
envof() {
  running "$1" || { printf '%s' "$UNREAD"; return; }
  # ⚠️ **`printenv` 의 1 과 `exec` 의 실패는 다른 일입니다.** 둘 다 비-0 이라 구별이 안 됩니다.
  #    그래서 **항상 찍히는 표시**를 같이 받습니다 -- 표시가 없으면 컨테이너를 못 읽은 것입니다.
  # 🔴 **`</dev/null` 이 없으면 부르는 쪽의 반복문이 한 바퀴만 돕니다.**
  #    `docker compose exec` 는 stdin 을 통째로 빨아들입니다 -- `while read … done < 파일`
  #    안에서 부르면 첫 번째 호출이 나머지 줄을 다 먹고, 반복문이 끝났는데 **전부 봤다고**
  #    말합니다. secrets 여덟 중 하나만 보고 초록이었습니다 (2026-09-17).
  out="$(dc exec -T "$1" sh -c "printenv \"$2\"; echo ___READ_OK___" 2>/dev/null </dev/null || true)"
  case "$out" in
    *___READ_OK___*) : ;;
    *) printf '%s' "$UNREAD"; return ;;
  esac
  printf '%s' "$(printf '%s' "$out" | tr -d '\r' | sed '$d')"
}

fails=0
# 색은 사람이 볼 때만. 관제 화면이 이 출력을 그대로 흘려보내는데 ANSI 가 섞이면
# 로그에 이스케이프 문자가 박힙니다 -- `lab` 과 같은 규칙입니다.
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  G=$'\033[32m'; R=$'\033[31m'; D=$'\033[2m'; Z=$'\033[0m'
else
  G=""; R=""; D=""; Z=""
fi
ok()   { printf '  %s✓%s %s\n' "$G" "$Z" "$1"; }
bad()  { printf '  %s✗%s %s\n     %s%s%s\n' "$R" "$Z" "$1" "$D" "$2" "$Z"; fails=$((fails+1)); }
skip() { printf '  %s· %s — %s%s\n' "$D" "$1" "$2" "$Z"; }
# ⚠️ **없어서 `command not found`(127) 로 조용히 지나갔습니다** (2026-09-17).
#    `set -e` 가 없어서 멈추지도 않고, 그 검사만 **출력이 통째로 사라졌습니다** --
#    초록도 빨강도 아닌 무(無)라 아무도 못 알아챕니다. `lab` 에는 있었는데 여기 없었습니다.
warn() { printf '  %s⚠%s %s\n' "$Y" "$Z" "$1"; }

echo "env-$(printf '%03d' "$SLOT") 안전장치 점검"
echo

# ① SQS 가 운영 큐를 못 본다
# 큐 이름만 보면 안 됩니다 -- 엔드포인트가 진짜 AWS 를 가리키면 이름을 바꿔도 위험합니다.
ep="$(envof server SPRING_CLOUD_AWS_SQS_ENDPOINT)"
q="$(envof server SQS_QUEUE_OUTBOUND)"
if [ "$ep" = "$UNREAD" ]; then
  bad "server 를 못 읽었습니다" "안 떠 있거나 기동 중입니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
elif [ -z "$ep" ]; then
  bad "SQS 엔드포인트가 비었습니다" "진짜 AWS 를 봅니다. 큐 이름이 '$q' 라도 오타 하나면 운영입니다."
elif [ "$q" = "heymoa-outbound" ] || [ "$q" = "heymoa-media" ]; then
  bad "큐 이름이 운영과 같습니다: $q" "엔드포인트가 막아 주지만 둘이 같이 풀리면 끝입니다."
else
  ok "SQS → $ep (큐 $q)"
fi

# ② AWS 자격이 안 들어가 있다 (S3 를 일부러 켠 경우는 뺍니다)
bucket="$(envof server AUDIO_S3_BUCKET)"
if [ "$bucket" = "$UNREAD" ]; then
  skip "S3·자격" "server 를 못 읽었습니다 (위에 이미 적었습니다)"
  creds=""
else
  # 🔴 **세지 않습니다. 이름을 봅니다.**
  #    예전에는 `ls | grep -c .` 로 세고 `-gt 1` 로 갈랐습니다 — 그래서 흔한 모양인
  #    **`credentials` 한 장짜리 `~/.aws` 를 물리면 「자격 없음」이라고 답했습니다**
  #    (2026-09-15 실측). 자격이 들어와 있는데 초록인 것이, 이 파일이 막으려던 바로 그 상황입니다.
  #    SDK 가 실제로 읽는 것은 `credentials` 와 `config` 둘입니다.
  if out="$(dc exec -T server sh -c 'ls -A /root/.aws 2>/dev/null' 2>/dev/null)"; then
    creds="$(printf '%s' "$out" | tr -d '\r' | grep -cE '^(credentials|config)$' || true)"
  else
    creds="$UNREAD"          # 못 읽었으면 「없다」가 아닙니다
  fi
fi

# 🔴 **파일만 보고 「자격 없음」이라고 답했습니다.** 박스에서는 자격이 파일이 아니라
#    **IMDS** 로 옵니다 -- hop 2 라 컨테이너까지 닿습니다. 그래서 버킷이 멀쩡히 돌고
#    있는데 「버킷은 켰는데 자격이 없습니다」라고 했습니다(2026-09-16, L-133).
#    **자격이 있나를 묻지, 파일이 있나를 묻지 않습니다.**
imds="$UNREAD"
if [ "$bucket" != "$UNREAD" ]; then
  out="$(dc exec -T server sh -c 'command -v curl >/dev/null 2>&1 || { echo ___NO_CURL___; exit 0; }
T=$(curl -s -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60" --max-time 2)
curl -s --max-time 2 -H "X-aws-ec2-metadata-token: $T" http://169.254.169.254/latest/meta-data/iam/security-credentials/
# ⚠️ **curl 은 끝 개행을 안 붙입니다.** 이 줄이 없으면 롤 이름과 표시가 같은 줄에 붙고,
#    `sed \$d` 가 그 줄을 통째로 지워서 **「IMDS 에 못 닿는다」로 뒤집힙니다**(2026-09-16 실측).
echo
echo ___READ_OK___' 2>/dev/null || true)"
  case "$out" in
    *___NO_CURL___*) imds="$UNREAD" ;;
    *___READ_OK___*) imds="$(printf '%s' "$out" | tr -d '\r' | sed '$d' | head -1)" ;;
  esac
fi
case "$imds" in
  "$UNREAD") : ;;
  "")        ok "컨테이너가 IMDS 에 못 닿습니다 (hop 1 이거나 박스가 아닙니다)" ;;
  *)         skip "컨테이너가 인스턴스 롤을 받습니다: $imds" \
               "IMDS hop 2 입니다 -- 랩에서 도는 PR 코드 전부가 이 자격을 씁니다. 지금은 롤이 좁아서(버킷 하나·dev 시크릿) 감당합니다([L-133])." ;;
esac
if [ "$bucket" = "$UNREAD" ]; then
  :
elif [ "$creds" = "$UNREAD" ]; then
  bad "AWS 자격을 못 봤습니다" "server 안을 못 읽었습니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
elif [ "${creds:-0}" -gt 0 ]; then
  if [ -n "$bucket" ]; then
    skip "AWS 자격이 들어 있습니다" "S3 를 일부러 켰습니다 (버킷 $bucket). 운영 버킷이 아닌지 보세요."
  else
    bad "AWS 자격이 들어 있는데 쓰는 곳이 없습니다" "그 자격은 S3 만이 아니라 SES·Secrets Manager 로도 나갑니다."
  fi
elif [ -n "$bucket" ] && [ -n "$imds" ] && [ "$imds" != "$UNREAD" ]; then
  skip "S3 를 일부러 켰습니다 (버킷 $bucket)" "자격은 파일이 아니라 **인스턴스 롤**($imds)에서 옵니다. 운영 버킷이 아닌지 보세요."
elif [ -n "$bucket" ] && [ "$imds" = "$UNREAD" ]; then
  bad "버킷은 켰는데 자격을 **못 봤습니다**: $bucket" "파일에도 없고 IMDS 도 확인 못 했습니다. **점검을 안 한 것이지 없는 것이 아닙니다.**"
elif [ -n "$bucket" ]; then
  bad "버킷은 켰는데 자격이 없습니다: $bucket" "적재가 401 로 실패하고, 실패는 삼켜집니다 — 조용히 소리를 잃습니다."
else
  ok "AWS 자격 없음 · S3 꺼짐"
fi
case "$bucket" in
  heymoa-audio) bad "운영 오디오 버킷을 가리킵니다" "dev 버킷은 heymoa-audio-dev 입니다." ;;
esac

# ③ 바깥 쓰기가 막혀 있다 (되돌릴 수 없는 것)
# 🔴 **환경변수만 보고 「막혔다」고 답했습니다.** 그런데 ai 에 그 설정이 **아예 없습니다**
#    -- pydantic 에 alias 가 없어 넘겨도 버립니다(patches/05 미적용). 변수가 안 보이니
#    `*)` 로 떨어져 **거짓 초록**이 났습니다(2026-09-16, L-133).
#    **없는 안전을 있다고 말하는 것이, 이 파일이 막으려던 바로 그것입니다.**
#    그래서 값보다 먼저 **가드가 이미지 안에 있는지**를 봅니다.
guard="$UNREAD"
out="$(dc exec -T ai sh -c 'grep -rlq EXTERNAL_WRITES_ENABLED /app/src 2>/dev/null && echo ___HAS___ || echo ___NONE___; echo ___READ_OK___' 2>/dev/null || true)"
case "$out" in
  *___READ_OK___*) case "$out" in *___HAS___*) guard=yes ;; *) guard=no ;; esac ;;
esac
w="$(envof ai EXTERNAL_WRITES_ENABLED)"
if [ "$guard" = "$UNREAD" ] || [ "$w" = "$UNREAD" ]; then
  bad "ai 를 못 읽었습니다" "안 떠 있거나 기동 중입니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
elif [ "$guard" = no ]; then
  bad "ai 에 바깥 쓰기 가드가 **없습니다**" "EXTERNAL_WRITES_ENABLED 를 읽는 코드가 이미지에 없습니다(patches/05 미적용). 지금 안전한 이유는 OAuth 가 더미라 **진짜 토큰이 없어서**입니다 -- 진짜 앱을 붙이는 순간 열립니다."
else
  case "$w" in
    true|1|yes) bad "ai 의 바깥 쓰기가 열려 있습니다" "에이전트가 진짜 Linear 이슈·GitHub 이슈를 만듭니다. 되돌릴 수 없습니다." ;;
    *)          ok "ai 바깥 쓰기 막힘 (읽기는 돕니다)" ;;
  esac
fi

# ④ 관측이 운영과 안 섞인다
res="$(envof server OTEL_RESOURCE_ATTRIBUTES)"
met="$(envof server OTEL_METRICS_EXPORTER)"
sdk="$(envof server OTEL_SDK_DISABLED)"
if [ "$sdk" = "$UNREAD" ]; then
  skip "OTel" "server 를 못 읽었습니다 (위에 이미 적었습니다)"
elif [ "$sdk" = "true" ]; then
  ok "OTel 꺼짐"
else
  # 🔴 **라벨만 보면 안 됩니다.** 보낼 곳이 없으면 SDK 가 기동에서 던지고
  #    **아무것도 안 나갑니다** -- 그런데 앱은 healthy 이고 이 검사는 초록이었습니다
  #    (2026-09-15 실측: `ConfigurationException: OTLP endpoint must be a valid URL: `).
  #    「켜짐」과 「나가고 있음」은 다른 말입니다.
  ep_otlp="$(envof server OTEL_EXPORTER_OTLP_ENDPOINT)"
  case "$res" in
    *deployment.environment=lab-*)
      if [ -z "$ep_otlp" ] || [ "$ep_otlp" = "$UNREAD" ]; then
        bad "OTel 을 켰는데 **보낼 곳이 없습니다**" \
            "OTEL_EXPORTER_OTLP_ENDPOINT 가 비어 SDK 가 기동에서 던집니다 — 앱은 멀쩡하고 관측만 조용히 죽습니다."
      else
        ok "OTel 켜짐 · $ep_otlp · $res"
      fi ;;
    *) bad "OTel 이 켜졌는데 환경 라벨이 lab- 이 아닙니다" "운영 대시보드와 알림에 섞입니다: ${res:-없음}" ;;
  esac
  [ "$met" = "none" ] || bad "메트릭을 보내고 있습니다" "무료 티어 활성 시리즈 10k 를 환경 수만큼 곱합니다 — 넘으면 **조용히 버려집니다.**"
fi

# ⑤ 쿠키가 환경끼리 안 섞인다
# 🔴 **무엇이 환경을 가르는가에 따라 정답이 뒤집힙니다.**
#    공인 주소(env-001.example.com)면 **호스트가 이미 가릅니다** -- 이름까지 가르면
#    web 의 `AUTH_COOKIE_NAMES` 가 리터럴이라 못 알아보고, proxy 의 SSR 직전 갱신이
#    통째로 안 돕니다. 로컬 포트(localhost:12101)면 브라우저에게 같은 호스트라
#    **이름으로 갈라야** 합니다. 2026-09-17 까지 이 검사는 포트만 전제했습니다.
c="$(envof server AUTH_ACCESS_TOKEN_COOKIE_NAME)"
origin="$(envof server APP_WEB_BASE_URL)"
case "$origin" in
  http://localhost:*|"") by_host=0 ;;
  *) by_host=1 ;;
esac
case "$c" in
  "$UNREAD") skip "쿠키" "server 를 못 읽었습니다 (위에 이미 적었습니다)" ;;
  "")     bad "쿠키 이름이 비었습니다" "변수가 빠졌습니다 — 환경끼리 세션이 덮입니다." ;;
  *env-*) if [ "$by_host" = 1 ]; then
            warn "쿠키 이름이 환경별입니다: $c — 공인 주소라 호스트가 이미 가릅니다. web 이 이 이름을 못 읽어 SSR 갱신이 안 됩니다."
          else ok "쿠키 이름이 환경별 · $c"; fi ;;
  *)      if [ "$by_host" = 1 ]; then ok "쿠키 이름이 평범 · $c (호스트가 가릅니다: $origin)"
          else bad "쿠키 이름이 환경별이 아닙니다: $c" "포트는 쿠키를 안 가릅니다 — 환경 둘을 한 브라우저로 열면 세션이 덮입니다."; fi ;;
esac

# ⑥ 쿠키가 운영으로 새지 않나
# 🔴 **형제 서브도메인은 브라우저에게 같은 사이트입니다.** `env-001.lab.heymoa.app` 이
#    `Domain=.heymoa.app` 쿠키를 심으면 그게 **운영 `heymoa.app` 으로도 갑니다.**
#    Public Suffix List 에 올리기 전까지는 막을 것이 `Domain` 생략뿐입니다.
# 🔴 **`AUTH_COOKIE_DOMAIN` 을 읽고 있었습니다 — 그런 프로퍼티가 없습니다.**
#    `auth.access-token.cookie.domain` 과 `auth.refresh-token.cookie.domain` **둘**입니다.
#    죽은 이름은 늘 빈 문자열이라 이 검사가 **무조건 초록**이었습니다. 그동안 실제로는
#    `Domain=localhost` 가 박혀 있었고, 브라우저가 쿠키를 버려서 **로그인이 무한히
#    반복**됐습니다 -- 서버 로그에는 「OAuth2 로그인 성공」만 찍혀서 안 보였습니다
#    (2026-09-17). 거짓 초록은 빨강보다 나쁩니다.
d="$(envof server AUTH_ACCESS_TOKEN_COOKIE_DOMAIN)"
dr="$(envof server AUTH_REFRESH_TOKEN_COOKIE_DOMAIN)"
[ "$d" = "$dr" ] || warn "access 와 refresh 의 쿠키 도메인이 다릅니다: '$d' vs '$dr'"
case "$d" in
  "$UNREAD") : ;;
  "")        ok "쿠키가 host-only — 운영으로 안 샙니다" ;;
  localhost) if [ "$by_host" = 1 ]; then
               bad "쿠키 도메인이 localhost 인데 주소는 $origin 입니다" "브라우저가 이 쿠키를 **버립니다** — 로그인은 성공한다고 찍히는데 세션이 안 남습니다. ./lab set N LAB_COOKIE_DOMAIN= 로 비우고 restart 하세요."
             else ok "쿠키 도메인 localhost (로컬)"; fi ;;
  *heymoa.app)
    bad "쿠키 도메인이 $d 입니다" "형제 서브도메인과 **운영**이 같은 사이트입니다 — 랩 쿠키가 heymoa.app 으로 갑니다. 비우세요(host-only)." ;;
  *)         warn "쿠키 도메인이 $d 입니다 — host-only 가 아닙니다." ;;
esac

# ⑦ `__Host-` 와 Domain 은 같이 못 씁니다
# 🔴 브라우저가 **쿠키를 통째로 거부**합니다 — 오류가 아니라 로그인이 조용히 안 됩니다.
#    `__Host-` 의 조건은 셋: `Secure` · `Path=/` · **`Domain` 없음**.
case "$c" in
  __Host-*)
    if [ -n "$d" ] && [ "$d" != "$UNREAD" ]; then
      bad "__Host- 쿠키에 Domain 이 있습니다: $d" "브라우저가 쿠키를 통째로 거부합니다 — 로그인이 **조용히** 안 됩니다. 도메인을 비우거나 접두어를 떼세요."
    else
      ok "__Host- 쿠키 · Domain 없음 — 형제 환경이 이 이름을 못 심습니다"
    fi ;;
esac

# ⑧ 박스의 IMDS 가 컨테이너에 안 열려 있다
# **여기만 AWS 에 묻습니다.** 나머지는 컨테이너에 묻는데, 이건 인스턴스 속성이라 그럴 수가
# 없습니다. 자격이 없으면 건너뜁니다 -- 노트북에서 돌릴 때가 그렇습니다.
INST="${LAB_INSTANCE_ID:-}"
if [ -z "$INST" ]; then
  skip "IMDS hop limit" "LAB_INSTANCE_ID 가 없습니다 (박스가 아니면 볼 것이 없습니다)"
elif ! command -v aws >/dev/null 2>&1; then
  # 🔴 **도구가 없는 것은 「괜찮다」가 아닙니다.** `lsof` 에서 같은 것을 고쳐 놓고
  #    (L-47) **같은 파일의 여기 둘을 안 봤습니다**(2026-09-15).
  bad "IMDS hop limit 을 못 봤습니다" "박스라고 했는데(LAB_INSTANCE_ID) aws CLI 가 없습니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
else
  hop="$(aws ec2 describe-instances --instance-ids "$INST" \
        --query 'Reservations[0].Instances[0].MetadataOptions.HttpPutResponseHopLimit' \
        --output text 2>/dev/null)"
  case "$hop" in
    1) ok "IMDS hop limit 1 — 컨테이너가 인스턴스 자격을 못 받습니다" ;;
    # ⚠️ **문구가 「못 읽었습니다」인데 판정이 통과였습니다.** 스스로 못 봤다고
    #    말하면서 초록을 냈습니다 — 이 세션에서 제일 노골적인 자리였습니다.
    "") bad "IMDS hop limit 을 못 읽었습니다" "권한이나 프로필 문제입니다. 박스의 hop 이 2 면 컨테이너가 인스턴스 롤을 받습니다 — **확인이 안 된 상태입니다.**" ;;
    *) bad "IMDS hop limit 이 $hop 입니다" "컨테이너가 인스턴스 롤 자격을 받습니다 — 랩에서 도는 PR 코드 전부가 그 자격을 씁니다. 결정사항 L-29." ;;
  esac
fi

# ⑨ 관제가 바깥에 안 열려 있다
# ⚠️ **`lsof` 가 없으면 「안 떠 있다」가 아니라 「못 봤다」입니다.** 예전에는 둘을 같은
#    `skip` 으로 답했습니다 — 도구가 없는 기계에서 이 검사는 **영원히 조용히 통과**합니다.
#    (예전에 `LAB_BIND` 를 읽어두고 **쓰지도 않았습니다.** 읽는 시늉만 하던 줄이라 지웠습니다.)
if ! command -v lsof >/dev/null 2>&1; then
  bad "관제 바인딩을 못 봤습니다" "이 기계에 lsof 가 없습니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
  listen="__SKIP__"
else
  listen="$(lsof -nP -iTCP:"${LAB_PORT:-7070}" -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $9}' | head -1)"
fi
if [ "$listen" = "__SKIP__" ]; then
  :
elif [ -z "$listen" ]; then
  skip "관제 화면" "그 포트를 아무도 안 듣고 있습니다 (관제가 안 떠 있습니다)."
elif [ "${listen%:*}" = "127.0.0.1" ] || [ "${listen%:*}" = "localhost" ]; then
  ok "관제 화면이 루프백에만 · $listen"
else
  # 🔴 **묶인 주소만 보고 판정하면 안 됩니다.** 루프백이 아닌 것은 **일부러**입니다 --
  #    터널 컨테이너가 host-gateway 로 호스트의 7070 을 봐야 하고, 루프백에 묶으면
  #    관제 화면이 통째로 안 열립니다. 그리고 `platform/server.mjs` 는 루프백이 아닐 때
  #    **신원 요구를 스스로 켭니다**(`NEEDS_ID = !LOOPBACK.test(BIND)`) -- 헤더가 없으면
  #    403 입니다. 2026-09-17 까지 이 검사는 그 장치를 모른 채 빨강을 냈습니다.
  #
  #    그래서 **묻지 않고 찔러 봅니다.** 신원 없는 요청이 실제로 막히는지가 판정입니다.
  #    🔴 **헤더 없이 찔러 보는 것만으로는 모자랍니다.** 예전 `actorOf` 는
  #       `x-forwarded-user` · `x-lab-actor` 도 신원으로 받았습니다 -- 아무나 보낼 수
  #       있는 헤더라 `curl -H 'x-lab-actor: 아무개'` 한 줄로 403 이 200 이 됐고,
  #       헤더 **없는** 요청만 보던 이 검사는 그동안 초록이었습니다 (2026-09-17).
  #       그래서 **위조해서** 찔러 보고, 그것이 막히는지를 판정으로 씁니다.
  u="http://127.0.0.1:${LAB_PORT:-7070}/"
  bare="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$u" 2>/dev/null || true)"
  forged="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
            -H 'x-lab-actor: forged@safety.check' \
            -H 'x-forwarded-user: forged@safety.check' "$u" 2>/dev/null || true)"
  case "$bare:$forged" in
    403:403) ok "관제 화면이 신원을 요구합니다 · $listen (헤더 없음·위조 둘 다 403)" ;;
    ""*|*:""|000*|*:000)
      bad "관제 화면을 못 찔러 봤습니다: $listen" "curl 이 없거나 응답이 없습니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**" ;;
    403:*)
      bad "관제 화면이 **위조한 신원**을 받습니다: $listen (위조 → $forged)" "헤더 없는 요청은 막는데 \`x-lab-actor\` 같은 헤더는 그대로 믿습니다. 앞단을 한 번 우회하면 관제 전체가 열립니다." ;;
    *)
      bad "관제 화면이 신원 없이 열립니다: $listen (→ $bare)" "환경을 띄우고 내리고 로그를 읽는 화면입니다. 앞단 인증이 없으면 아무나 만집니다." ;;
  esac
fi

# ⑩ web 이 **목을 보고 있지 않나**
# 이 검사가 있는 이유: 2026-09-15 에 랩의 web 이 MSW 목으로 돌고 있었습니다.
# `heymoa-web/.env.local` 이 `NEXT_PUBLIC_API_MOCKING=enabled` 를 켜 두는데 그 파일이
# 볼륨으로 같이 올라오고, compose 가 그 키를 **안 정해서** 빈 자리를 파일이 채웠습니다.
# 화면은 멀쩡한데 프론트가 이 환경의 server 를 **아예 안 부릅니다.**
if ! running web; then
  skip "web 목 여부" "web 이 안 떠 있습니다 (--web 으로 띄웁니다)"
else
  mock="$(envof web NEXT_PUBLIC_API_MOCKING)"
  if [ "$mock" = "$UNREAD" ]; then
    bad "web 을 못 읽었습니다" "기동 중입니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
  elif [ -z "$mock" ]; then
    bad "web 에 NEXT_PUBLIC_API_MOCKING 이 비어 있습니다" \
        ".env.local 이 그 빈 자리를 채웁니다. compose 에서 명시하세요."
  elif [ "$mock" = "enabled" ]; then
    bad "web 이 목(MSW)으로 돌고 있습니다" \
        "프론트가 이 환경의 server 를 안 부릅니다. 화면이 맞아 보여도 아무것도 안 맞물립니다."
  else
    ok "web 이 진짜 server 를 봅니다 (목 $mock)"
  fi
fi

# ⑪ 받아온 시크릿이 **정말 컨테이너 안까지 닿았나**
# 이 검사가 있는 이유: 2026-09-15 에 `secrets.env` 가 server 에는 안 닿고 있었습니다.
# `${VAR}` 보간은 --env-file 만 읽고 `env_file:` 은 안 읽습니다 -- 그래서 그 키가
# `environment:` 에 `${VAR:-기본값}` 으로도 적혀 있으면 **기본값이 이깁니다.**
# 「받았습니다 (3 개)」까지는 초록이고, 앱은 더미 키로 돌고 있었습니다.
if [ ! -f "$HERE/secrets.env" ]; then
  skip "시크릿 전달" "secrets.env 가 없습니다. 업체 키가 더미라 전사·화자 분리·모델 호출이 실패합니다."
else
  miss=""; unread=""
  while IFS='=' read -r k v; do
    case "$k" in ''|'#'*) continue ;; esac
    [ -n "$v" ] || continue          # 빈 값은 원래 안 넣은 것입니다
    for svc in server ai; do
      got="$(envof "$svc" "$k")"
      if [ "$got" = "$UNREAD" ]; then unread="$unread $svc"
      elif [ -n "$got" ] && [ "$got" != "$v" ]; then miss="$miss $svc:$k"
      fi
    done
  done < "$HERE/secrets.env"
  if [ -n "$unread" ]; then
    bad "시크릿 전달을 못 봤습니다 ($unread)" "안 떠 있거나 기동 중입니다. **점검을 안 한 것이지 닿은 것이 아닙니다.**"
  elif [ -n "$miss" ]; then
    bad "받아온 시크릿이 덮였습니다:$miss" "compose.yml 의 environment 기본값이 이겼습니다. 앱이 더미 키로 돌고 있습니다."
  else
    ok "secrets.env 의 값이 server·ai 안까지 그대로 닿았습니다"
  fi
fi

# ⑫ 초대 메일이 ministack 밖으로 못 나간다 (L-158)
# 판정은 labdb 의 sesGuard 한 곳 — 배포(deploy-finish)·사전 점검(pf:ses)과 같은 규칙으로 도는 컨테이너를 봅니다.
if ! running server; then
  bad "server 를 못 읽었습니다 (메일)" "안 떠 있거나 기동 중입니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**"
else
  ses="$(node --no-warnings --input-type=module -e 'const m = await import(process.argv[1]); const g = m.sesGuard(Number(process.argv[2])); console.log(g.bad.length ? "BAD " + g.bad.join(" / ") : g.enabled ? "ON" : "OFF")' "$HERE/platform/labdb.mjs" "$SLOT" 2>/dev/null)"
  case "$ses" in
    OFF)   ok "초대 메일 발송 꺼짐 (로그만)" ;;
    ON)    ok "초대 메일 → ministack 만 ($(envof server AWS_ENDPOINT_URL_SESV2))" ;;
    BAD*)  bad "초대 메일이 밖으로 나갈 수 있습니다" "${ses#BAD }" ;;
    *)     bad "메일 가드를 못 돌렸습니다" "node 나 labdb 를 못 불렀습니다. **점검을 안 한 것이지 안전한 것이 아닙니다.**" ;;
  esac
fi

echo
if [ "$fails" -eq 0 ]; then
  printf '%s안전장치 전부 닫혀 있습니다.%s\n' "$G" "$Z"
else
  printf '%s%d 곳이 열려 있습니다.%s 위의 설명을 보세요.\n' "$R" "$fails" "$Z"
  exit 1
fi
