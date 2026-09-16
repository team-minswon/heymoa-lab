# import 블록을 한자리에 모은다. 「이 코드는 새로 만드는 코드가 아니라 **이미 있는 것을
# 가져오는 코드**」라는 사실이 파일 하나로 보인다.
#
# 전부 성공해서 plan 이 "No changes" 가 되면 이 파일은 지워도 된다. 남겨두면 매번
# 실물을 다시 읽어 대조하니, 이 자리의 목적(실물을 읽는다)에는 남기는 편이 낫다.
#
# ID 출처: 2026-09-14 `aws ... describe/list` 읽기 전용 전수.

# --- 네트워크 ---
import {
  to = aws_vpc.main
  id = "vpc-00a27b208cb814690"
}
import {
  to = aws_internet_gateway.main
  id = "igw-01cf4d28e42cf0379"
}

import {
  to = aws_subnet.this["public_a"]
  id = "subnet-0b7a79a21fbaf14df"
}
import {
  to = aws_subnet.this["public_b"]
  id = "subnet-0677c2d75152dc14a"
}
import {
  to = aws_subnet.this["private_a"]
  id = "subnet-0e58c4a9314636f84"
}
import {
  to = aws_subnet.this["private_b"]
  id = "subnet-03e9b9ab06bca0003"
}

import {
  to = aws_route_table.public
  id = "rtb-0c40256d00e8c015c"
}
import {
  to = aws_route_table.private["a"]
  id = "rtb-009d23f87037d84b0"
}
import {
  to = aws_route_table.private["b"]
  id = "rtb-01713391b5f5c1a74"
}

# 라우트 테이블 연결은 `서브넷ID/라우트테이블ID` 로 가져온다.
import {
  to = aws_route_table_association.public["public_a"]
  id = "subnet-0b7a79a21fbaf14df/rtb-0c40256d00e8c015c"
}
import {
  to = aws_route_table_association.public["public_b"]
  id = "subnet-0677c2d75152dc14a/rtb-0c40256d00e8c015c"
}
import {
  to = aws_route_table_association.private["a"]
  id = "subnet-0e58c4a9314636f84/rtb-009d23f87037d84b0"
}
import {
  to = aws_route_table_association.private["b"]
  id = "subnet-03e9b9ab06bca0003/rtb-01713391b5f5c1a74"
}

import {
  to = aws_vpc_endpoint.s3
  id = "vpce-0881f772011e57dd1"
}

# rtb-0baac69e672d38ba0 은 VPC 의 main route table 이다. 연결된 서브넷이 없고 local
# 라우트만 있다. 가져오지 않는다 — 가져오면 aws_default_route_table 로 잡아야 하는데,
# 아무도 안 쓰는 것을 코드에 올리는 값이 없다.

# --- 보안그룹 ---
import {
  to = aws_security_group.alb
  id = "sg-0aea3a8f012ec4051"
}
import {
  to = aws_security_group.task
  id = "sg-089179d9e8038f959"
}
import {
  to = aws_security_group.database
  id = "sg-0c8a1a612ac37eb15"
}
import {
  to = aws_security_group.valkey
  id = "sg-07ab0940ddd5cccf6"
}

import {
  to = aws_vpc_security_group_ingress_rule.alb_http
  id = "sgr-005ad1b7d2514d6f8"
}
import {
  to = aws_vpc_security_group_ingress_rule.alb_https
  id = "sgr-0566676fb6161014a"
}
import {
  to = aws_vpc_security_group_ingress_rule.task_from_alb_app
  id = "sgr-04c7f69e9326f4653"
}
import {
  to = aws_vpc_security_group_ingress_rule.task_from_alb_health
  id = "sgr-0677999c11a1dedba"
}
import {
  to = aws_vpc_security_group_ingress_rule.task_self_ai
  id = "sgr-027cec4e471e1d0af"
}
import {
  to = aws_vpc_security_group_ingress_rule.task_self_server
  id = "sgr-0cdc62525746a4702"
}
import {
  to = aws_vpc_security_group_ingress_rule.db_from_task
  id = "sgr-0eb2f644e059e3150"
}
import {
  to = aws_vpc_security_group_ingress_rule.valkey_from_task
  id = "sgr-07930736fa210cbe6"
}

import {
  to = aws_vpc_security_group_egress_rule.all["alb"]
  id = "sgr-0e96ca0ca884dfe51"
}
import {
  to = aws_vpc_security_group_egress_rule.all["task"]
  id = "sgr-052c2d5c82277e0eb"
}
import {
  to = aws_vpc_security_group_egress_rule.all["database"]
  id = "sgr-041bc0fe55c8c8798"
}
import {
  to = aws_vpc_security_group_egress_rule.all["valkey"]
  id = "sgr-0bdcedcca4935a43b"
}

# --- 데이터 저장소 ---
import {
  to = aws_db_subnet_group.postgres
  id = "heymoa-database-subnets"
}
import {
  to = aws_db_instance.postgres
  id = "heymoa-postgres"
}

import {
  to = aws_elasticache_subnet_group.valkey
  id = "heymoa-valkey-subnets"
}
import {
  to = aws_elasticache_replication_group.valkey
  id = "heymoa-valkey"
}

import {
  to = aws_s3_bucket.audio
  id = "heymoa-audio"
}
import {
  to = aws_s3_bucket_public_access_block.audio
  id = "heymoa-audio"
}
import {
  to = aws_s3_bucket_ownership_controls.audio
  id = "heymoa-audio"
}
import {
  to = aws_s3_bucket_server_side_encryption_configuration.audio
  id = "heymoa-audio"
}

# --- 엣지 ---
import {
  to = aws_lb.main
  id = "arn:aws:elasticloadbalancing:ap-northeast-2:110080810555:loadbalancer/app/heymoa-alb/a4f3b6dd098e7bd5"
}
import {
  to = aws_lb_target_group.app
  id = "arn:aws:elasticloadbalancing:ap-northeast-2:110080810555:targetgroup/heymoa-app-fargate-tg/d72d6e2b8b84df7b"
}
import {
  to = aws_lb_listener.https
  id = "arn:aws:elasticloadbalancing:ap-northeast-2:110080810555:listener/app/heymoa-alb/a4f3b6dd098e7bd5/56b0b9e274c75543"
}
import {
  to = aws_lb_listener.http_redirect
  id = "arn:aws:elasticloadbalancing:ap-northeast-2:110080810555:listener/app/heymoa-alb/a4f3b6dd098e7bd5/ead343ea3d900abc"
}

# --- 컴퓨트 ---
import {
  to = aws_ecs_cluster.main
  id = "heymoa"
}
import {
  to = aws_service_discovery_http_namespace.main
  id = "ns-nhdgylwl7dkoomk2"
}

import {
  to = aws_ecr_repository.this["heymoa-server"]
  id = "heymoa-server"
}
import {
  to = aws_ecr_repository.this["heymoa-ai"]
  id = "heymoa-ai"
}
import {
  to = aws_ecr_lifecycle_policy.this["heymoa-server"]
  id = "heymoa-server"
}
import {
  to = aws_ecr_lifecycle_policy.this["heymoa-ai"]
  id = "heymoa-ai"
}

import {
  to = aws_cloudwatch_log_group.ecs["/ecs/heymoa-server"]
  id = "/ecs/heymoa-server"
}
import {
  to = aws_cloudwatch_log_group.ecs["/ecs/heymoa-ai"]
  id = "/ecs/heymoa-ai"
}

# --- 일부러 안 가져오는 것 ---
#
#   ECS 서비스 heymoa-server · heymoa-ai  → deploy.yml 이 소유자다 (compute.tf 주석)
#   ECS 태스크 정의 heymoa-server:8 · heymoa-ai:6 → 같은 이유. 이미지 태그가 배포마다 바뀐다
#   IAM 역할 6개                      → 인라인 정책 본문이 없다 (compute.tf)
#   Secrets Manager 4개               → 값이 state 에 평문으로 박힌다 (compute.tf)
#   ACM 인증서                        → DNS 검증이 Cloudflare 에 있다 (edge.tf)
#   EC2 i-0bcdbac952b20e944 (bastion) → 손으로 띄웠다 지우는 것이라 코드로 굳힐 값이 없다
#   Elastic IP 2개                    → amazon-elb 가 소유한 ENI 에 붙어 있다. 우리 것이 아니다
