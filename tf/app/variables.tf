variable "env" {
  type    = string
  default = "dev"
}

# platform 레이어의 출력에서 채운다: cd ../platform && terraform output
variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "cluster_name" { type = string }
variable "ecr_server_url" { type = string }
variable "ecr_ai_url" { type = string }
variable "execution_role_arn" { type = string }
variable "ai_task_role_arn" { type = string }

# 띄울 커밋 SHA. ECR 에 그 태그가 있어야 한다 — deploy.yml 과 같은 규칙이다.
variable "server_image_tag" { type = string }
variable "ai_image_tag" { type = string }

# ai 는 게이트웨이 키가 없으면 조립에서 모델 클라이언트를 만들다 죽는다.
# ⚠️ 기본값이 **prod 시크릿**이다. LLM 게이트웨이 키는 과금 키라 섞여도 데이터가 안 섞이지만,
# 섞기 싫으면 heymoa/ai/dev 를 만들어 여기를 바꾼다.
variable "llm_api_key_secret" {
  type    = string
  default = "arn:aws:secretsmanager:ap-northeast-2:110080810555:secret:heymoa/ai/prod-aqAajw:LLM_API_KEY::"
}
