# ECS 클러스터 · ECR · 로그 그룹 · Cloud Map 네임스페이스.
#
# ⚠️ **ECS 서비스와 태스크 정의는 여기서 관리하지 않는다.** deploy.yml 이 배포마다
# 새 리비전을 등록하고 update-service 를 친다. terraform 이 그것을 소유하면 배포가
# 끝날 때마다 plan 에 diff 가 뜨고, 다음 apply 가 **방금 배포한 이미지를 되돌린다.**
# 소유자는 하나여야 한다 — 여기서는 GitHub Actions 가 소유자다.

resource "aws_ecs_cluster" "main" {
  name = "heymoa"

  setting {
    name  = "containerInsights"
    value = "disabled" # 태스크 단위 지표는 Grafana 가 갖는다
  }

  # 서비스가 namespace 를 안 적어도 이 클러스터에 뜨면 Service Connect 를 여기로 붙는다.
  service_connect_defaults {
    namespace = aws_service_discovery_http_namespace.main.arn
  }

  lifecycle { prevent_destroy = true }
}

# Service Connect 의 이름 공간. DNS 가 아니라 HTTP 네임스페이스다 —
# 이름 풀이를 ECS 에이전트가 하고 Route53 private zone 이 필요 없다.
resource "aws_service_discovery_http_namespace" "main" {
  name        = "heymoa"
  description = "ECS Service Connect"

  lifecycle { prevent_destroy = true }
}

locals {
  ecr_lifecycle = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "tagless images are build leftovers - remove after 1 day"
        selection    = { tagStatus = "untagged", countType = "sinceImagePushed", countUnit = "days", countNumber = 1 }
        action       = { type = "expire" }
      },
      {
        rulePriority = 2
        description  = "keep the newest 30 tagged images - rollback window"
        selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }
        action       = { type = "expire" }
      },
    ]
  })
}

resource "aws_ecr_repository" "this" {
  for_each = toset(["heymoa-server", "heymoa-ai"])

  name = each.value

  # 태그가 커밋 SHA 라 같은 태그가 다른 이미지를 가리키면 안 된다. 되돌리기가 거짓말이 된다.
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "AES256" }

  lifecycle { prevent_destroy = true }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each = aws_ecr_repository.this

  repository = each.value.name
  policy     = local.ecr_lifecycle
}

resource "aws_cloudwatch_log_group" "ecs" {
  for_each = toset(["/ecs/heymoa-server", "/ecs/heymoa-ai"])

  name              = each.value
  retention_in_days = 14
}

# --- 관리하지 않고 읽기만 하는 것들 ---
#
# IAM 역할: 인라인 정책 본문이 코드에 없다. import 하면 terraform 이 「정책이 없네」라며
# **지우려 든다.** 역할을 코드로 옮기는 것은 정책까지 같이 옮기는 별도의 일이다.
data "aws_iam_role" "ecs_execution" { name = "heymoa-ecs-execution-role" }
data "aws_iam_role" "ecs_task" { name = "heymoa-ecs-task-role" }
data "aws_iam_role" "ai_task" { name = "heymoa-ai-task-role" }

# 시크릿: import 하면 **값이 state 에 평문으로 박힌다.** ARN 만 읽는다.
data "aws_secretsmanager_secret" "server_prod" { name = "heymoa/server/prod" }
data "aws_secretsmanager_secret" "ai_prod" { name = "heymoa/ai/prod" }
data "aws_secretsmanager_secret" "valkey_auth" { name = "heymoa/valkey/auth" }
