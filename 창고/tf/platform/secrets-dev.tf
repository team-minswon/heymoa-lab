# dev 시크릿 — **껍데기만 만든다. 값은 손으로 넣는다.**
#
# 값을 terraform 에 적으면 state 파일에 **평문으로 박힌다.** 그래서 여기서는 그릇만 만들고,
# 채우는 것은 콘솔이나 CLI 의 일로 남긴다. `ignore_changes` 가 그 약속이다.
#
# 왜 필요한가: 지금 `heymoa/server/dev` 도 `heymoa/ai/dev` 도 없다. 그래서 로컬에서
# 진짜 Google 로그인이나 진짜 모델을 한 번 보려면 **prod 시크릿을 노트북에 내려받게 된다.**
# 그릇이 있으면 그 경로가 안 생긴다.
#
# 채우기:
#   aws --profile heymoa secretsmanager put-secret-value \
#     --secret-id heymoa/server/dev --secret-string file://server-dev.json

resource "aws_secretsmanager_secret" "server_dev" {
  name        = "heymoa/server/dev"
  description = "로컬·dev 전용. prod 와 같은 키 이름, 다른 값."

  # 하루 만에 지웠다 다시 만들 수 있게. prod 시크릿은 기본 30일 유예를 그대로 둔다.
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret" "ai_dev" {
  name        = "heymoa/ai/dev"
  description = "로컬·dev 전용. LLM_API_KEY 가 핵심이다."

  recovery_window_in_days = 7
}

# 채워야 하는 키 목록을 코드에 남긴다. 실물 태스크 정의에서 읽은 것이라, 무엇을 빠뜨렸는지가
# 여기 하나로 보인다. **값이 아니라 이름만이다.**
locals {
  server_dev_keys = [
    # 가짜로 충분한 것 — application-local.yml 이 이미 갖고 있다. 안 넣어도 된다.
    #   ACCESS_TOKEN_SECRET · REFRESH_TOKEN_HASH_SECRET · INTERNAL_API_TOKEN
    #   INTEGRATION_TOKEN_ENCRYPTION_KEY · INTEGRATION_TOKEN_ENCRYPTION_SALT
    #   INTEGRATION_OAUTH_STATE_KEY
    #
    # 가짜로는 그 경로가 안 도는 것 — **dev 전용 계정에서 발급받아 넣는다.**
    "OAUTH2_GOOGLE_CLIENT_ID",
    "OAUTH2_GOOGLE_CLIENT_SECRET",
    "OAUTH2_LINEAR_CLIENT_ID",
    "OAUTH2_LINEAR_CLIENT_SECRET",
    "OAUTH2_GITHUB_CLIENT_ID",
    "OAUTH2_GITHUB_CLIENT_SECRET",
    "SONIOX_API_KEY",
    "PYANNOTE_API_KEY",
    "PYANNOTE_WEBHOOK_SECRET",
  ]

  ai_dev_keys = ["LLM_API_KEY"]
}

output "dev_secret_keys" {
  description = "채워야 하는 키 이름. 값은 여기 없다."
  value = {
    "heymoa/server/dev" = local.server_dev_keys
    "heymoa/ai/dev"     = local.ai_dev_keys
  }
}
