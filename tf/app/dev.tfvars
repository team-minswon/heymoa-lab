# platform 레이어의 출력에서 그대로 옮긴 값들이다.
#   cd ../platform && terraform output
vpc_id            = "vpc-00a27b208cb814690"
public_subnet_ids = ["subnet-0b7a79a21fbaf14df", "subnet-0677c2d75152dc14a"]
cluster_name      = "heymoa"

ecr_server_url = "110080810555.dkr.ecr.ap-northeast-2.amazonaws.com/heymoa-server"
ecr_ai_url     = "110080810555.dkr.ecr.ap-northeast-2.amazonaws.com/heymoa-ai"

execution_role_arn = "arn:aws:iam::110080810555:role/heymoa-ecs-execution-role"
ai_task_role_arn   = "arn:aws:iam::110080810555:role/heymoa-ai-task-role"

# 2026-09-14 기준 prod 가 돌고 있는 SHA. 다른 것을 보고 싶으면 여기만 바꾼다.
server_image_tag = "5a7075844a07f8c8a0ce031d0c139c7f159acf61"
ai_image_tag     = "f4ab8e894d1cd172facf282e8ee76855dfee03f7"
