# bastion — RDS 로 들어가는 문이자, 쓰기로 하면 dev 스택이 사는 박스.
#
# ## 왜 여기에 dev 를 얹어도 되나 (2026-09-14 실측 근거)
#
# 이 박스는 `heymoa-ecs-task-sg` 를 달고 있어서 **prod RDS(5432)·Valkey(6379)에 네트워크로
# 닿는다.** 컨테이너는 호스트 ENI 로 나가므로 호스트의 SG 를 그대로 물려받는다 — 박스 위
# 컨테이너도 같이 닿는다는 뜻이다. 그런데 실제로 위험이 되려면 둘이 더 필요하고, 둘 다 없다.
#
#   ① **자격 증명이 없다.** 인스턴스 역할이 `AmazonSSMManagedInstanceCore` 하나뿐이고
#      인라인 정책이 0개다. Secrets Manager 를 못 읽어서 **RDS 비밀번호를 못 얻는다.**
#   ② **들어올 문이 없다.** `heymoa-ecs-task-sg` 인바운드에 CIDR 규칙이 하나도 없다 —
#      전부 SG 참조다. 공인 IP 가 있어도 인터넷에서 열린 포트가 0개다.
#
# 🔴 **그래서 지켜야 할 선은 하나다: 이 SG 에 `0.0.0.0/0` 인바운드를 추가하지 않는다.**
# 컨트롤 플레인 UI 든 dev API 든, 포트를 여는 순간 ②가 무너지고 그때 ①만 남는다.
# UI 는 SSM 포트 포워딩으로 본다(`dev/box.sh ui`). dev API 를 밖에 내야 하면 박스에
# 포트를 여는 게 아니라 **ALB 리스너 규칙**으로 낸다 — 그 길은 이미 뚫려 있다
# (`heymoa-ecs-task-sg` 가 ALB SG 에서 8080 을 이미 받는다).

variable "bastion_instance_type" {
  description = <<-TXT
    t4g.nano(512 MiB)로는 스택이 안 뜬다 — 구 박스에서 JVM 힙만 460 MB 를 실측했다.
    dev 스택을 얹으려면 올린다. 이 값을 바꾸면 terraform 이 **인스턴스를 멈췄다 켠다.**

      t4g.nano    512 MiB   지금. 발판 전용
      t4g.medium    4 GiB   빠듯하다. web 을 빼고 server+ai+postgres+valkey 만
      t4g.large     8 GiB   여유. ai·web 의 실사용을 아직 안 쟀으니 안전한 쪽
  TXT
  type        = string
  default     = "t4g.nano"
}

variable "bastion_root_volume_size" {
  description = "8 GiB 는 이미지 몇 장이면 찬다. dev 를 얹으면 30 정도. 늘린 뒤 파일시스템 확장은 box.sh bootstrap 이 한다."
  type        = number
  default     = 8
}

resource "aws_instance" "bastion" {
  ami           = "ami-04414524e8ec9648e" # AL2023 arm64 kernel-6.18
  instance_type = var.bastion_instance_type
  subnet_id     = aws_subnet.this["public_a"].id

  # 🟢 키 페어가 없다. SSM 으로만 들어간다 — 관리할 사설키가 존재하지 않는다.
  vpc_security_group_ids = [aws_security_group.task.id]
  iam_instance_profile   = "heymoa-bastion-ssm-profile"

  # NAT 이 없어서 이게 없으면 SSM 엔드포인트에도 ECR 에도 못 나간다.
  associate_public_ip_address = true

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required" # IMDSv2 강제
    # 🟢 2 여야 **컨테이너 안에서** 인스턴스 역할을 쓸 수 있다. 1이면 호스트만 된다.
    http_put_response_hop_limit = 2
  }

  root_block_device {
    volume_size           = var.bastion_root_volume_size
    volume_type           = "gp3"
    encrypted             = true
    delete_on_termination = true
    tags                  = { Name = "heymoa-bastion-root" }
  }

  tags = { Name = "heymoa-bastion" }

  # AMI 가 바뀌면 terraform 이 박스를 **다시 만들려** 든다. AL2023 은 저절로 갱신되므로
  # 그걸 따라가지 않는다 — 박스를 새로 굽는 것은 사람이 정할 일이다.
  lifecycle {
    ignore_changes = [ami]
  }
}

import {
  to = aws_instance.bastion
  id = "i-0bcdbac952b20e944"
}

output "bastion_instance_id" { value = aws_instance.bastion.id }

# dev 스택을 돌리는 데 필요한 권한. **역할 자체는 관리하지 않고 인라인 정책 하나만 더한다** —
# 기존 역할을 import 하면 terraform 이 모르는 것을 지우려 들기 때문이다.
#
# 이 정책의 진짜 값은 **허용한 것이 아니라 안 허용한 것**이다. 지금은 박스가 prod 시크릿을
# 못 읽는 것이 「정책을 안 붙여서」인데, 그건 사고로 깨진다. 여기서 `heymoa/*/dev` 와
# `heymoa-audio-dev` 만 적어 두면 **prod 를 안 주는 것이 기록된 규칙**이 된다.
resource "aws_iam_role_policy" "bastion_dev" {
  name = "heymoa-bastion-dev-stack"
  role = "heymoa-bastion-ssm-role"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "EcrPull"
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken"]
        Resource = "*" # 이 액션은 리소스를 안 받는다
      },
      {
        Sid    = "EcrPullRepos"
        Effect = "Allow"
        Action = [
          "ecr:BatchCheckLayerAvailability",
          "ecr:BatchGetImage",
          "ecr:GetDownloadUrlForLayer",
        ]
        Resource = [for r in aws_ecr_repository.this : r.arn]
      },
      {
        Sid      = "DevSecretsOnly"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [aws_secretsmanager_secret.server_dev.arn, aws_secretsmanager_secret.ai_dev.arn]
      },
      {
        Sid      = "DevBucketOnly"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.audio_dev.arn}/*"
      },
      {
        Sid      = "DevBucketList"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.audio_dev.arn
      },
    ]
  })
}
