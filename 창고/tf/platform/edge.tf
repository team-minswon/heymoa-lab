# ALB. api.heymoa.app 이 들어오는 유일한 문이고, pyannote webhook 도 같은 길로 들어온다.
#
# 인증서는 **관리하지 않는다.** DNS 검증 레코드가 Cloudflare 에 있어서 terraform 이
# 발급을 끝까지 못 몬다. 이미 발급된 것을 읽기만 한다.
data "aws_acm_certificate" "api" {
  domain   = "api.heymoa.app"
  statuses = ["ISSUED"]
}

resource "aws_lb" "main" {
  name               = "heymoa-alb"
  load_balancer_type = "application"
  internal           = false
  security_groups    = [aws_security_group.alb.id]
  subnets            = [aws_subnet.this["public_a"].id, aws_subnet.this["public_b"].id]

  # STOMP heartbeat 10s · SSE keepalive 15s 라 120 에 안 걸린다.
  idle_timeout = 120

  enable_deletion_protection       = true
  enable_cross_zone_load_balancing = true
  enable_http2                     = true

  # 뒤쪽이 원래 Host 를 봐야 한다. OAuth 리다이렉트 URL 을 서버가 스스로 만든다.
  preserve_host_header = true
  client_keep_alive    = 28800

  # 🟡 액세스 로그가 꺼져 있다. 「어느 태스크로 갔나」를 ALB 쪽에서 못 본다.
  # 📌 안 켜기로 했다 — 지표가 Grafana 에 이미 있다.

  lifecycle { prevent_destroy = true }
}

resource "aws_lb_target_group" "app" {
  name             = "heymoa-app-fargate-tg"
  port             = 8080
  protocol         = "HTTP"
  protocol_version = "HTTP1"
  vpc_id           = aws_vpc.main.id

  # awsvpc 라 태스크마다 ENI 다. instance 타입을 못 쓴다.
  target_type = "ip"

  health_check {
    protocol            = "HTTP"
    path                = "/actuator/health"
    port                = "8081"
    interval            = 10
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 2
    matcher             = "200"
  }

  # 300 이던 것을 60 으로 내렸다. 09-02 첫 배포가 7분 26초 정지를 만들었다.
  #
  # ⚠️ 태스크 정의의 stopTimeout 이 30 이라 **이것보다 짧다.** ALB 가 60초를 기다리는데
  # ECS 는 30초에 SIGKILL 한다 — 긴 요청이 잘릴 수 있다. 안 고쳤다.
  deregistration_delay = 60

  # 🟢 끄기로 확정했다. WebSocket 은 Upgrade 시점에 TCP 로 이미 한 태스크에 귀속되고,
  # 켜면 재연결이 **죽은 태스크로 다시 가려 한다.**
  stickiness {
    enabled = false
    type    = "lb_cookie"
  }

  lifecycle { prevent_destroy = true }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09"
  certificate_arn   = data.aws_acm_certificate.api.arn

  default_action {
    type = "forward"

    # AWS 가 둘을 같이 돌려준다 — 위는 편의용 거울이다. 하나만 적으면 plan 이
    # 나머지 하나를 지우려 든다.
    target_group_arn = aws_lb_target_group.app.arn

    # target_group_arn 한 줄로 적으면 plan 이 실물의 forward 블록을 지우려 든다.
    forward {
      target_group {
        arn    = aws_lb_target_group.app.arn
        weight = 1
      }
    }
  }

  lifecycle { prevent_destroy = true }
}

resource "aws_lb_listener" "http_redirect" {
  load_balancer_arn = aws_lb.main.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "redirect"
    redirect {
      protocol    = "HTTPS"
      port        = "443"
      status_code = "HTTP_301"
    }
  }

  lifecycle { prevent_destroy = true }
}
