# 네트워크. 2026-09-14 라이브 describe 로 뜬 실물이다.
#
# NAT 이 0개고 태스크가 public 서브넷에 공인 IP 로 뜬다 (ADR-0004). private 서브넷에는
# 기본 라우트가 없어서 RDS 와 Valkey 의 관리형 ENI 만 산다.

resource "aws_vpc" "main" {
  cidr_block           = "10.30.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = "heymoa-vpc" }

  lifecycle { prevent_destroy = true }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "heymoa-igw" }

  lifecycle { prevent_destroy = true }
}

locals {
  subnets = {
    public_a  = { cidr = "10.30.0.0/20", az = "ap-northeast-2a", name = "heymoa-subnet-public1-ap-northeast-2a" }
    public_b  = { cidr = "10.30.16.0/20", az = "ap-northeast-2b", name = "heymoa-subnet-public2-ap-northeast-2b" }
    private_a = { cidr = "10.30.128.0/20", az = "ap-northeast-2a", name = "heymoa-subnet-private1-ap-northeast-2a" }
    private_b = { cidr = "10.30.144.0/20", az = "ap-northeast-2b", name = "heymoa-subnet-private2-ap-northeast-2b" }
  }
}

resource "aws_subnet" "this" {
  for_each = local.subnets

  vpc_id            = aws_vpc.main.id
  cidr_block        = each.value.cidr
  availability_zone = each.value.az

  # 🔴 public 서브넷인데도 false 다. ECS 서비스가 assignPublicIp=ENABLED 를 **직접** 켜서
  # 나가는 길을 얻는다. 새 서비스를 만들 때 그 플래그를 빠뜨리면 이미지를 못 받아
  # CannotPullContainerError 로 죽는다.
  map_public_ip_on_launch = false

  tags = { Name = each.value.name }

  lifecycle { prevent_destroy = true }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = { Name = "heymoa-rtb-public" }

  lifecycle { prevent_destroy = true }
}

# private 라우트 테이블 둘. 기본 라우트가 없고 S3 게이트웨이 엔드포인트만 달려 있다.
# 그 엔드포인트 라우트는 aws_vpc_endpoint 쪽이 소유하므로 여기서 route 를 안 적는다.
resource "aws_route_table" "private" {
  for_each = {
    a = { name = "heymoa-rtb-private1-ap-northeast-2a" }
    b = { name = "heymoa-rtb-private2-ap-northeast-2b" }
  }

  vpc_id = aws_vpc.main.id
  tags   = { Name = each.value.name }

  lifecycle { prevent_destroy = true }
}

resource "aws_route_table_association" "public" {
  for_each = toset(["public_a", "public_b"])

  subnet_id      = aws_subnet.this[each.value].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "private" {
  for_each = { a = "private_a", b = "private_b" }

  subnet_id      = aws_subnet.this[each.value].id
  route_table_id = aws_route_table.private[each.key].id
}

# 🟡 붙어는 있는데 **쓰는 주체가 없다.** private 서브넷의 ENI 는 RDS 둘 · Valkey 둘뿐이고
# 셋 다 S3 를 안 부른다. S3 를 부르는 것은 public 서브넷의 태스크라서 IGW 로 나간다.
# 지우자는 판단은 아직 안 났다 — 태스크를 private 으로 옮기면 그때 이게 일한다.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.ap-northeast-2.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = [for rt in aws_route_table.private : rt.id]

  tags = { Name = "heymoa-vpce-s3" }
}
