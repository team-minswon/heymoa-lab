#!/usr/bin/env bash
# dev 시크릿을 Secrets Manager 에서 받아 `secrets.env` 로 떨굽니다. compose 가 그걸 읽습니다.
#
# **왜 파일인가.** compose 가 프로세스 치환을 못 받습니다. 대신 수명을 짧게 가져갑니다 —
# `clean` 으로 지우고, `.gitignore` 가 막고, `chmod 600` 을 겁니다.
#
# 🔴 **prod 는 일부러 안 받습니다.** 받을 수 있게 만들어 두면 언젠가 받습니다.
set -euo pipefail

# 🔴 **`:-` 가 아니라 `-` 입니다.** 박스에는 `heymoa` 프로파일이 아예 없습니다 --
#    인스턴스 롤로 붙거든요. `:-` 로 두면 빈 값을 「안 정한 것」으로 보고 heymoa 를
#    넣고, aws 가 "그런 프로파일 없음"으로 죽는데, 이 스크립트는 그걸
#    **「시크릿이 없다」로 잘못 보고**합니다 (2026-09-16 박스에서 밟았습니다).
# 🔴 **`AWS_PROFILE=` 빈 문자열은 CLI 를 죽입니다** -- "The config profile () could not
#    be found". 빈 값을 「없음」이 아니라 **「이름이 빈 프로파일」**로 읽습니다.
#    그래서 부르는 쪽에 맡기지 않고 여기서 판단합니다: **있으면 쓰고, 없으면 안 씁니다.**
#    노트북은 heymoa 프로파일로, 박스는 인스턴스 롤로 붙습니다 -- 같은 명령으로요.
PROFILE="${AWS_PROFILE-heymoa}"
unset AWS_PROFILE
AWSCLI=(aws --region "${AWS_REGION:-ap-northeast-2}")
if [ -n "$PROFILE" ] && aws configure list-profiles 2>/dev/null | grep -qx "$PROFILE"; then
  AWSCLI+=(--profile "$PROFILE")
fi
OUT="$(dirname "$0")/secrets.env"
IDS="${LAB_SECRET_IDS:-heymoa/server/dev heymoa/ai/dev}"

if [ "${1:-pull}" = "clean" ]; then
  rm -f "$OUT" && echo "지웠습니다: $OUT"
  exit 0
fi

# 🔴 **없는 시크릿을 조용히 넘기지 않습니다.** 예전에는 `|| echo '{}'` 로 삼켜서,
#    시크릿이 아예 없는데도 「받았습니다 (0 개)」로 끝났습니다 — 받은 줄 알고 띄우면
#    앱이 기본값으로 떠서 **무엇이 비었는지 모르는 채** 이상하게 굽니다.
missing=""
for id in $IDS; do
  "${AWSCLI[@]}" secretsmanager describe-secret --secret-id "$id" >/dev/null 2>&1 \
    || missing="$missing $id"
done
if [ -n "$missing" ]; then
  cat >&2 <<EOF
✗ Secrets Manager 에 그 시크릿이 없습니다:$missing

  랩용 시크릿은 **따로 만들어야 합니다.** 운영 것을 복사해 쓰지 마세요 — 랩이
  운영 키를 들고 있으면 막아 둔 나머지가 의미가 없어집니다.

  만드는 법 (값은 화면·인자·히스토리 어디에도 안 남깁니다):

    umask 077
    aws secretsmanager create-secret \\
      --name heymoa/server/dev --description 'heymoa-lab runtime secrets' \\
      --secret-string file:///dev/stdin <<'JSON'
    { "SONIOX_API_KEY": "", "OAUTH2_GOOGLE_CLIENT_ID": "", "OAUTH2_GOOGLE_CLIENT_SECRET": "" }
    JSON

  비워 둘 키는 \`null\` 이 아니라 **빈 문자열**을 씁니다. \`null\` 은 문자열 "null" 이 되어
  \`\${VAR:?}\` 를 통과합니다.

  업체(pyannote·Soniox·LLM)는 언제나 진짜라 키가 필요합니다.
EOF
  exit 1
fi

{
  echo "# $(TZ=Asia/Seoul date '+%F %T') 에 받았습니다. 손으로 고치지 마세요 — 다시 받으면 덮입니다."
  for id in $IDS; do
    "${AWSCLI[@]}" secretsmanager get-secret-value \
      --secret-id "$id" --query SecretString --output text \
    | python3 -c 'import json,sys
for k, v in json.load(sys.stdin).items():
    if k == "AUDIO_S3_BUCKET": continue   # 랩의 것 — 아래에서 씁니다
    # 값에 개행이나 = 가 있으면 여기서 깨집니다. 지금 쓰는 키는 전부 단순 문자열입니다.
    print(f"{k}={v}")'
  done
  # 버킷 이름은 시크릿이 아니라 랩의 것입니다(L-152 `heymoa-lab`). dev 시크릿에는 옛 `heymoa-lab-audio`(지워져 404)가
  # 남아 있어, 띄울 때마다 다시 받게 된 뒤(269a078) 녹음 적재가 NoSuchBucket 으로 실패했습니다(20261007T112325Z F1.5).
  echo "AUDIO_S3_BUCKET=${LAB_AUDIO_BUCKET:-heymoa-lab}"
} > "$OUT"

chmod 600 "$OUT"
count=$(grep -cv '^#' "$OUT" || true)
if [ "$count" -eq 0 ]; then
  echo "⚠ 시크릿은 있는데 **키가 하나도 없습니다.** 내용이 빈 JSON 입니다." >&2
fi
echo "받았습니다: $OUT ($count 개)"
