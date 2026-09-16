# dev 앱 레이어. `terraform apply` 로 뜨고 `terraform destroy` 로 흔적 없이 사라진다.
#
# **prod 의 데이터 저장소를 안 쓴다.** postgres 와 valkey 를 Fargate 컨테이너로 같이 띄운다.
# 공유하지 않는 이유는 둘이다.
#
#   ① Valkey 가 noeviction 이다. dev 가 키를 채우면 prod 의 **쓰기가 에러로 떨어진다** —
#      메모리가 차면 조용히 버리는 게 아니라 거절하기 때문이다.
#   ② RDS 가 db.t4g.micro(1 GiB)다. max_connections 를 실측하지 못했고(붙을 발판이 없다),
#      기본 파라미터 공식으로는 100 남짓이다. prod 가 이미 4 태스크 × 풀을 쓴다.
#
# 대신 껐다 켜면 데이터가 빈다. dev 니까 그게 맞다 — 영속이 필요하면 그건 dev 가 아니라
# 두 번째 운영 환경이고, 값이 다른 일이다.
#
# ALB 에 안 붙인다. 태스크가 공인 IP 로 떠서 바로 때릴 수 있고, ALB 에 붙이려면
# dev-api.heymoa.app 인증서부터 새로 받아야 한다. 붙이는 법은 ../README.md 에 있다.

locals {
  name = "heymoa-${var.env}"

  # prod 태스크와 같은 자리에 뜨지만 SG 가 다르다. 이 SG 는 prod RDS·Valkey 규칙에
  # 등장하지 않으므로 **dev 가 prod 데이터에 닿을 길이 없다.**
  log_group = "/ecs/${local.name}"
}

resource "aws_security_group" "dev" {
  name        = "${local.name}-sg"
  description = "heymoa ${var.env} - self only, no prod data store access"
  vpc_id      = var.vpc_id
}

# 넷이 서로를 Service Connect 이름으로 부른다. 자기 참조 하나면 전부 풀린다.
resource "aws_vpc_security_group_ingress_rule" "self" {
  security_group_id            = aws_security_group.dev.id
  referenced_security_group_id = aws_security_group.dev.id
  ip_protocol                  = "-1"
  description                  = "dev tasks talk to each other"
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.dev.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# prod 네임스페이스(heymoa)를 쓰면 dev 의 `heymoa-server` 별칭이 **prod 것과 부딪힌다.**
resource "aws_service_discovery_http_namespace" "dev" {
  name = local.name
}

resource "aws_cloudwatch_log_group" "dev" {
  name              = local.log_group
  retention_in_days = 1 # dev 로그를 14일 보관할 이유가 없다
}

# --- 태스크 정의 넷 ---

locals {
  common_log = {
    logDriver = "awslogs"
    options = {
      "awslogs-group"         = local.log_group
      "awslogs-region"        = "ap-northeast-2"
      "awslogs-stream-prefix" = "ecs"
    }
  }
}

resource "aws_ecs_task_definition" "postgres" {
  family                   = "${local.name}-postgres"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = var.execution_role_arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }

  container_definitions = jsonencode([{
    name = "postgres"
    # ai 가 vector·pg_trgm 을 쓴다. 소수점 버전은 prod(18.4)와 다르다 — pgvector 가
    # 굽는 태그를 따라간다. 마이그레이션이 갈리면 그때 맞춘다.
    image        = "pgvector/pgvector:pg18"
    portMappings = [{ containerPort = 5432, name = "postgres", appProtocol = "http" }]
    environment = [
      { name = "POSTGRES_USER", value = "heymoa" },
      { name = "POSTGRES_PASSWORD", value = "heymoa" },
      { name = "POSTGRES_DB", value = "heymoa" },
    ]
    # server 는 heymoa, ai 는 heymoa_ai 를 쓴다. 둘째 DB 와 확장은 여기서 만든다.
    command = ["sh", "-c", <<-SH
      docker-entrypoint.sh postgres &
      until pg_isready -U heymoa; do sleep 1; done
      psql -U heymoa -d heymoa -c 'CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;'
      psql -U heymoa -tc "SELECT 1 FROM pg_database WHERE datname='heymoa_ai'" | grep -q 1 || psql -U heymoa -c 'CREATE DATABASE heymoa_ai'
      psql -U heymoa -d heymoa_ai -c 'CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;'
      wait
    SH
    ]
    logConfiguration = local.common_log
  }])
}

resource "aws_ecs_task_definition" "valkey" {
  family                   = "${local.name}-valkey"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = var.execution_role_arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }

  container_definitions = jsonencode([{
    name         = "valkey"
    image        = "valkey/valkey:9.1"
    portMappings = [{ containerPort = 6379, name = "valkey", appProtocol = "http" }]
    # TLS·AUTH 없이 돈다. VPC 안 SG 하나에 갇혀 있고, prod 와 달리 여기엔 지킬 것이 없다.
    logConfiguration = local.common_log
  }])
}

resource "aws_ecs_task_definition" "ai" {
  family                   = "${local.name}-ai"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = var.execution_role_arn
  task_role_arn            = var.ai_task_role_arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }

  container_definitions = jsonencode([{
    name         = "heymoa-ai"
    image        = "${var.ecr_ai_url}:${var.ai_image_tag}"
    portMappings = [{ containerPort = 8000, name = "ai", appProtocol = "http" }]
    # ponytail: 마이그레이션을 기동에 붙였다. desiredCount 가 1 이라 경합이 없다.
    # dev 를 2대로 늘리면 둘이 동시에 돌아 서로를 밟는다 — 그때 run-task 로 뗀다.
    entryPoint = ["sh", "-c"]
    command    = ["alembic upgrade head && exec opentelemetry-instrument uvicorn heymoa.main:app --host 0.0.0.0 --port 8000"]
    environment = [
      # local 이면 Secrets Manager 를 안 읽고 환경변수만 본다.
      { name = "APP_ENV", value = "local" },
      { name = "DATABASE_URL", value = "postgresql+psycopg://heymoa:heymoa@postgres:5432/heymoa_ai" },
      { name = "VALKEY_URL", value = "redis://valkey:6379/0" },
      { name = "SERVER_BASE_URL", value = "http://server:8080" },
      { name = "TRUSTED_CALLBACK_ORIGINS", value = "http://server:8080" },
      { name = "GATEWAY_BASE_URL", value = "https://openrouter.ai/api/v1" },
      { name = "LOG_LEVEL", value = "INFO" },
      # OTel 을 끈다. 켜면 dev 트레이스가 prod 대시보드에 섞인다.
      { name = "OTEL_SDK_DISABLED", value = "true" },
    ]
    secrets          = [{ name = "LLM_API_KEY", valueFrom = var.llm_api_key_secret }]
    logConfiguration = local.common_log
  }])
}

resource "aws_ecs_task_definition" "server" {
  family                   = "${local.name}-server"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = var.execution_role_arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }

  container_definitions = jsonencode([{
    name  = "heymoa-app"
    image = "${var.ecr_server_url}:${var.server_image_tag}"
    portMappings = [
      { containerPort = 8080, name = "http", appProtocol = "http" },
      { containerPort = 8081 },
    ]
    # ALB 가 없으니 컨테이너가 스스로 건강을 말한다.
    healthCheck = {
      command     = ["CMD-SHELL", "curl -fsS http://127.0.0.1:8081/actuator/health || exit 1"]
      interval    = 30
      timeout     = 5
      retries     = 3
      startPeriod = 90
    }
    environment = [
      # 🟢 local 프로필이라 **prod 시크릿을 하나도 안 읽는다.** application-local.yml 이
      # 토큰·암호화 키를 전부 가짜 값으로 갖고 있다.
      { name = "SPRING_PROFILES_ACTIVE", value = "local" },
      { name = "SPRING_DATASOURCE_URL", value = "jdbc:postgresql://postgres:5432/heymoa" },
      { name = "REDIS_HOST", value = "valkey" },
      { name = "REDIS_PORT", value = "6379" },
      { name = "ANALYSIS_AI_BASE_URL", value = "http://ai:8000" },
      { name = "ANALYSIS_AI_CALLBACK_BASE_URL", value = "http://server:8080" },
      # application.yml 이 기본값 없이 요구하는 둘. 가짜로 채운다 —
      # 그래서 **이 dev 스택에서 Google 로그인은 안 된다.** 로그인이 필요하면 compose 로 간다.
      { name = "OAUTH2_GOOGLE_CLIENT_ID", value = "dev-placeholder" },
      { name = "OAUTH2_GOOGLE_CLIENT_SECRET", value = "dev-placeholder" },
      { name = "OTEL_SDK_DISABLED", value = "true" },
      { name = "JAVA_OPTS", value = "-Xmx1g" },
    ]
    logConfiguration = local.common_log
  }])
}

# --- 서비스 넷 ---

locals {
  services = {
    postgres = { td = aws_ecs_task_definition.postgres.arn, port = "postgres", num = 5432 }
    valkey   = { td = aws_ecs_task_definition.valkey.arn, port = "valkey", num = 6379 }
    ai       = { td = aws_ecs_task_definition.ai.arn, port = "ai", num = 8000 }
    server   = { td = aws_ecs_task_definition.server.arn, port = "http", num = 8080 }
  }
}

resource "aws_ecs_service" "this" {
  for_each = local.services

  name            = "${local.name}-${each.key}"
  cluster         = var.cluster_name
  task_definition = each.value.td
  launch_type     = "FARGATE"
  desired_count   = 1

  # 데이터 저장소가 컨테이너라 겹치면 안 된다. 새것을 띄우기 전에 옛것을 내린다.
  deployment_minimum_healthy_percent = 0
  deployment_maximum_percent         = 100

  # destroy 할 때 태스크가 다 내려갈 때까지 기다리지 않는다 — 「바로 내린다」가 목적이다.
  wait_for_steady_state = false

  network_configuration {
    subnets         = var.public_subnet_ids
    security_groups = [aws_security_group.dev.id]
    # 🔴 NAT 이 없다. 이걸 빼면 ECR 이미지를 못 받아 CannotPullContainerError 로 죽는다.
    assign_public_ip = true
  }

  service_connect_configuration {
    enabled   = true
    namespace = aws_service_discovery_http_namespace.dev.arn

    service {
      port_name      = each.value.port
      discovery_name = each.key
      client_alias {
        port     = each.value.num
        dns_name = each.key # 서로를 postgres· valkey· ai· server 로 부른다
      }
    }
  }
}
