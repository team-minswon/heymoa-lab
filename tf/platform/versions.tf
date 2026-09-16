terraform {
  # import 블록을 쓴다. CLI `terraform import` 는 state 만 건드리고 코드에 흔적이 안 남아,
  # 무엇을 왜 가져왔는지 6개월 뒤에 아무도 모른다.
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # state 는 로컬이다. 이 자리는 **지금 있는 것을 코드로 읽으려고** 만든 임시 자리고,
  # 아직 팀이 같이 apply 하지 않는다. 같이 쓰게 되면 그때 S3 로 옮긴다 — ../README.md 참조.
}

variable "aws_profile" {
  description = <<-TXT
    노트북에서는 SSO 프로파일을 쓰고, **박스나 CI 에서는 비운다** — 그러면 SDK 기본 체인이
    인스턴스 역할이나 OIDC 자격을 집는다. 프로파일을 박아 두면 박스에서 못 돈다.
  TXT
  type        = string
  default     = "heymoa"
}

provider "aws" {
  region = "ap-northeast-2"
  # 빈 문자열이면 null 로 넘겨 SDK 기본 체인에 맡긴다.
  profile = var.aws_profile != "" ? var.aws_profile : null
}

# default_tags 를 일부러 안 건다. 실물에는 그 태그가 없어서, 걸면 **모든 리소스가 diff 로
# 뜬다.** 실물을 읽는 것이 목적인 자리에서 그 소음은 목적을 가린다.
