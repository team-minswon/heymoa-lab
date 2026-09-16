# app 레이어가 읽는 값들. terraform_remote_state 대신 이 출력을 보고 app/dev.tfvars 를
# 채운다 — 레이어를 느슨하게 두면 platform 을 안 건드리고 app 만 부쉈다 만들 수 있다.

output "vpc_id" { value = aws_vpc.main.id }

output "public_subnet_ids" {
  value = [aws_subnet.this["public_a"].id, aws_subnet.this["public_b"].id]
}

output "ecs_cluster_name" { value = aws_ecs_cluster.main.name }
output "cloudmap_namespace_arn" { value = aws_service_discovery_http_namespace.main.arn }

output "alb_arn" { value = aws_lb.main.arn }
output "alb_dns_name" { value = aws_lb.main.dns_name }
output "https_listener_arn" { value = aws_lb_listener.https.arn }
output "alb_security_group_id" { value = aws_security_group.alb.id }

output "ecr_repository_urls" {
  value = { for k, v in aws_ecr_repository.this : k => v.repository_url }
}

output "execution_role_arn" { value = data.aws_iam_role.ecs_execution.arn }

output "rds_endpoint" { value = aws_db_instance.postgres.address }
output "valkey_primary_endpoint" {
  value = aws_elasticache_replication_group.valkey.primary_endpoint_address
}

# 로컬 compose 의 AUDIO_S3_BUCKET 에 넣는 값.
output "dev_audio_bucket" { value = aws_s3_bucket.audio_dev.bucket }
