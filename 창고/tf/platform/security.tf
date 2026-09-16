# 보안그룹. 🟢 CIDR 인바운드 규칙이 하나도 없다 — ALB 만 인터넷을 보고, 나머지는 전부
# SG 참조다. 태스크 IP 가 재기동마다 바뀌어서 IP 로는 애초에 못 적는다.
#
# 규칙을 aws_security_group 의 inline 블록이 아니라 규칙 리소스로 쪼갠다. inline 은
# 하나를 고칠 때 전체를 지웠다 다시 만들고, 그 사이 트래픽이 끊긴다.

resource "aws_security_group" "alb" {
  name        = "heymoa-alb-sg"
  description = "ALB inbound from internet"
  vpc_id      = aws_vpc.main.id

  lifecycle { prevent_destroy = true }
}

resource "aws_security_group" "task" {
  name        = "heymoa-ecs-task-sg"
  description = "ECS Fargate task SG for heymoa-server (APP-534)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "heymoa-ecs-task-sg" }

  lifecycle { prevent_destroy = true }
}

resource "aws_security_group" "database" {
  name        = "heymoa-database-sg"
  description = "Allow PostgreSQL from heymoa application"
  vpc_id      = aws_vpc.main.id

  lifecycle { prevent_destroy = true }
}

resource "aws_security_group" "valkey" {
  name        = "heymoa-valkey-sg"
  description = "heymoa Valkey - inbound 6379 from ECS task SG (added later)"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "heymoa-valkey-sg" }

  lifecycle { prevent_destroy = true }
}

# --- ALB: 인터넷에서 들어오는 유일한 문 ---

resource "aws_vpc_security_group_ingress_rule" "alb_http" {
  security_group_id = aws_security_group.alb.id
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "alb_https" {
  security_group_id = aws_security_group.alb.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

# --- 태스크: ALB 에서 둘, 자기 자신에서 둘 ---

resource "aws_vpc_security_group_ingress_rule" "task_from_alb_app" {
  security_group_id            = aws_security_group.task.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
  description                  = "ALB to app"
}

# 헬스체크가 8080 이 아니라 8081 로 간다. actuator 를 별도 포트에 두어 /actuator 가
# 공개 리스너에 안 걸리게 했다 — 이 규칙을 빼면 타깃이 영원히 unhealthy 다.
resource "aws_vpc_security_group_ingress_rule" "task_from_alb_health" {
  security_group_id            = aws_security_group.task.id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = 8081
  to_port                      = 8081
  description                  = "ALB health check"
}

# 자기 참조 둘. Service Connect 로 server ↔ ai 가 VPC 안에서 서로를 부른다.
# 이 둘이 없으면 ai 콜백이 IGW 와 Cloudflare 를 돌아 나갔다 들어온다.
resource "aws_vpc_security_group_ingress_rule" "task_self_ai" {
  security_group_id            = aws_security_group.task.id
  referenced_security_group_id = aws_security_group.task.id
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
  description                  = "heymoa-ai task via Service Connect"
}

resource "aws_vpc_security_group_ingress_rule" "task_self_server" {
  security_group_id            = aws_security_group.task.id
  referenced_security_group_id = aws_security_group.task.id
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
  description                  = "ai to server via Service Connect"
}

# --- 데이터 저장소: 태스크 SG 에서만 ---

resource "aws_vpc_security_group_ingress_rule" "db_from_task" {
  security_group_id            = aws_security_group.database.id
  referenced_security_group_id = aws_security_group.task.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "from heymoa-ecs-task-sg (APP-534)"
}

resource "aws_vpc_security_group_ingress_rule" "valkey_from_task" {
  security_group_id            = aws_security_group.valkey.id
  referenced_security_group_id = aws_security_group.task.id
  ip_protocol                  = "tcp"
  from_port                    = 6379
  to_port                      = 6379
  description                  = "ECS task to Valkey"
}

# --- 아웃바운드: 넷 다 전체 허용 ---

resource "aws_vpc_security_group_egress_rule" "all" {
  for_each = {
    alb      = aws_security_group.alb.id
    task     = aws_security_group.task.id
    database = aws_security_group.database.id
    valkey   = aws_security_group.valkey.id
  }

  security_group_id = each.value
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}
