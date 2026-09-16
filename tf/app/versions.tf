terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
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

  default_tags {
    tags = {
      Env       = var.env
      ManagedBy = "terraform"
    }
  }
}
