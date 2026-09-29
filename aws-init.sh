#!/bin/sh
# MiniStack 에 큐를 만듭니다. **앱이 안 만듭니다** — `queue-not-found-strategy: FAIL` 이라
# 이름을 오타 내면 조용히 빈 큐가 생기는 대신 기동에서 터집니다. 만드는 것은 여기 한 곳입니다.
#
# DLQ 와 redrive 를 같이 겁니다. 안 걸면 못 처리하는 메시지가 영원히 돌고,
# **랩에서 그걸 못 보면 운영에서 처음 봅니다.**
set -eu
EP="http://ministack:4566"
R="${AWS_REGION:-ap-northeast-2}"
# ⚠️ `--no-cli-pager` 를 안 씁니다 -- **v2 전용 플래그**라 v1 에서 `Unknown options` 로 죽습니다.
# ministack 이미지의 aws 는 v1 입니다(그 이미지를 재사용하려고 골랐습니다). v1 은 TTY 가
# 아니면 원래 페이저를 안 띄우므로 이 플래그가 없어도 같은 동작입니다.
q() { aws --endpoint-url "$EP" --region "$R" sqs "$@"; }

for name in "$SQS_QUEUE_OUTBOUND" "$SQS_QUEUE_MEDIA"; do
  q create-queue --queue-name "${name}-dlq" >/dev/null
  arn=$(q get-queue-attributes --queue-url "$EP/000000000000/${name}-dlq" \
        --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)
  # maxReceiveCount 3 -- 세 번 실패하면 DLQ 로. 운영과 같은 값입니다.
  q create-queue --queue-name "$name" --attributes \
    "{\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$arn\\\",\\\"maxReceiveCount\\\":\\\"3\\\"}\",\"VisibilityTimeout\":\"30\"}" >/dev/null
  echo "큐 준비됨: $name (+dlq)"
done

# ai 가 소비하는 두 큐(APP-711 NOTE_DELETED · APP-752 회의 분석). 소비자 visibility 가 120초라 큐도 120초,
# maxReceiveCount 5 — 운영 heymoa-meeting-analysis 와 같은 값입니다.
for name in "$SQS_QUEUE_AI" "$SQS_QUEUE_ANALYSIS"; do
  q create-queue --queue-name "${name}-dlq" >/dev/null
  arn=$(q get-queue-attributes --queue-url "$EP/000000000000/${name}-dlq" \
        --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)
  q create-queue --queue-name "$name" --attributes \
    "{\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$arn\\\",\\\"maxReceiveCount\\\":\\\"5\\\"}\",\"VisibilityTimeout\":\"120\"}" >/dev/null
  echo "큐 준비됨: $name (+dlq)"
done
