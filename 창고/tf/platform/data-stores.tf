# RDS · Valkey · S3. 셋 다 **지우면 되돌릴 수 없는 것**이라 prevent_destroy 를 건다.
# 이 자리에서 실수로 destroy 를 치는 것이 이 코드의 가장 큰 위험이다.

resource "aws_db_subnet_group" "postgres" {
  name        = "heymoa-database-subnets"
  description = "database subnets"
  subnet_ids  = [aws_subnet.this["private_a"].id, aws_subnet.this["private_b"].id]

  lifecycle { prevent_destroy = true }
}

resource "aws_db_instance" "postgres" {
  identifier     = "heymoa-postgres"
  engine         = "postgres"
  engine_version = "18.4"
  instance_class = "db.t4g.micro"

  allocated_storage = 20
  # 🟢 실측에서 새로 나온 것: 스토리지 오토스케일링이 켜져 있다. 20 GiB 에서
  # 최대 1000 GiB 까지 저절로 는다. 14-AWS-실측.md 에는 없는 사실이다.
  max_allocated_storage = 1000
  storage_type          = "gp2"
  storage_encrypted     = true
  kms_key_id            = "arn:aws:kms:ap-northeast-2:110080810555:key/1c781c2b-0050-451b-a3c2-0abf7f7654a9"

  # 🟢 Multi-AZ. 주 2a → 대기 2b 동기 복제.
  multi_az               = true
  publicly_accessible    = false
  db_subnet_group_name   = aws_db_subnet_group.postgres.name
  vpc_security_group_ids = [aws_security_group.database.id]
  parameter_group_name   = "default.postgres18"
  port                   = 5432

  username = "heymoa_admin"
  # 비밀번호가 코드에도 state 에도 안 들어간다. AWS 가 `rds!db-...` 시크릿을 돌린다.
  manage_master_user_password = true

  backup_retention_period      = 7
  backup_window                = "16:38-17:08"
  maintenance_window           = "mon:18:21-mon:18:51"
  auto_minor_version_upgrade   = true
  copy_tags_to_snapshot        = true
  ca_cert_identifier           = "rds-ca-rsa2048-g1"
  performance_insights_enabled = true

  performance_insights_retention_period = 7

  # 아래 둘은 API 가 안 돌려주는 terraform 전용 값이다. 안 적으면 매 plan 에 뜬다.
  apply_immediately   = false
  skip_final_snapshot = false

  # 🟡 실물이 꺼져 있다. 켜는 것이 맞지만 그것은 **이 코드가 아니라 판단**이고,
  # 여기서 조용히 바꾸면 「실물을 읽는다」는 이 자리의 약속이 깨진다.
  deletion_protection = false

  # 엔진 마이너 버전이 유지보수 창에서 저절로 오른다. 그때마다 diff 로 뜨는 것을 막는다.
  lifecycle {
    prevent_destroy = true
    ignore_changes  = [engine_version]
  }
}

resource "aws_elasticache_subnet_group" "valkey" {
  name        = "heymoa-valkey-subnets"
  description = "heymoa Valkey - private1(2a)/private2(2b), same pair as RDS"
  subnet_ids  = [aws_subnet.this["private_a"].id, aws_subnet.this["private_b"].id]

  lifecycle { prevent_destroy = true }
}

resource "aws_elasticache_replication_group" "valkey" {
  replication_group_id = "heymoa-valkey"
  description          = "heymoa Valkey - STOMP broker relay + agent chat replay log"

  engine         = "valkey"
  engine_version = "9.1" # AWS 가 마이너까지만 받는다. 실물 패치는 9.1.0
  node_type      = "cache.t4g.micro"
  port           = 6379

  num_cache_clusters         = 2
  multi_az_enabled           = true
  automatic_failover_enabled = true

  subnet_group_name    = aws_elasticache_subnet_group.valkey.name
  security_group_ids   = [aws_security_group.valkey.id]
  parameter_group_name = "heymoa-valkey9"

  transit_encryption_enabled = true
  at_rest_encryption_enabled = true

  # AUTH 토큰을 여기서 안 만진다. 실물은 heymoa/valkey/auth 로 돌고, 여기서 값을 읽으면
  # state 에 평문으로 박힌다. 토큰 회전은 콘솔/CLI 의 일로 남긴다.

  maintenance_window         = "mon:10:00-mon:11:00"
  snapshot_window            = "01:00-02:00"
  auto_minor_version_upgrade = true

  # 🔴 스냅숏 0개다. 채팅 프레임과 노트 팬아웃이 여기 얹혀 있어서, 잃으면 도는 턴이 끊긴다.
  # 실물이 0이라 0으로 적는다 — 고치는 것은 별도 판단이다.
  snapshot_retention_limit = 0

  tags = {
    Name    = "heymoa-valkey"
    Project = "PRO-43"
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [auth_token, engine_version]
  }
}

resource "aws_s3_bucket" "audio" {
  bucket = "heymoa-audio"

  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_public_access_block" "audio" {
  bucket                  = aws_s3_bucket.audio.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "audio" {
  bucket = aws_s3_bucket.audio.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "audio" {
  bucket = aws_s3_bucket.audio.id

  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
    bucket_key_enabled = true
  }
}

# 🟡 수명주기 규칙이 없다. 녹음이 계속 쌓인다. 이것은 인프라가 아니라 **제품 결정**이라
# (얼마나 오래 보관한다고 약속했나) 여기서 정하지 않는다.

# --- 이 레이어에서 유일하게 **새로 만드는** 것 ---
#
# 나머지는 전부 이미 있는 것을 import 한다. 이것 하나만 apply 가 실제로 만든다.
#
# 왜 필요한가: 화자 분리가 「S3 에 적재 → 합본 → presigned URL → 업체가 받아 감」이라
# S3 를 건너뛸 수가 없다. 그런데 **MinIO 로 못 바꾼다** — S3AudioObjectStore ·
# S3MergedAudioStore · S3MergedAudioSource 어디에도 endpointOverride 가 없어서
# SDK 가 무조건 진짜 AWS 를 본다. 코드를 고치느니 버킷 하나를 두는 것이 싸다.
#
# prod 버킷(heymoa-audio)을 로컬에서 쓰면 개발 중 녹음이 운영 데이터에 섞인다.
resource "aws_s3_bucket" "audio_dev" {
  bucket = "heymoa-audio-dev"

  # dev 라서 지울 수 있어야 한다. prod 쪽 prevent_destroy 와 정확히 반대다.
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "audio_dev" {
  bucket                  = aws_s3_bucket.audio_dev.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "audio_dev" {
  bucket = aws_s3_bucket.audio_dev.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

# 🟢 prod 에 없는 것을 dev 에는 둔다. 개발하며 만든 녹음이 영원히 쌓일 이유가 없다.
resource "aws_s3_bucket_lifecycle_configuration" "audio_dev" {
  bucket = aws_s3_bucket.audio_dev.id

  rule {
    id     = "expire-7d"
    status = "Enabled"
    filter {}
    expiration { days = 7 }
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
}

# 버킷은 private 그대로 둔다. 업체가 받아 가는 것은 **presigned URL** 이라
# 버킷을 열 필요가 없다 — 서명에 든 시간(PRESIGN_TTL)만큼만 그 객체가 열린다.
