# 태스크의 공인 IP 는 terraform 이 모른다(서비스가 태스크를 뒤에서 굴린다).
# 띄운 다음 이 명령으로 읽는다 — README 에도 같은 것이 있다.
output "how_to_reach_it" {
  value = <<-TXT
    aws --profile heymoa ecs list-tasks --cluster ${var.cluster_name} --service-name ${aws_ecs_service.this["server"].name} \
      --query 'taskArns[0]' --output text \
    | xargs -I{} aws --profile heymoa ecs describe-tasks --cluster ${var.cluster_name} --tasks {} \
      --query 'tasks[0].attachments[0].details[?name==`networkInterfaceId`].value' --output text \
    | xargs -I{} aws --profile heymoa ec2 describe-network-interfaces --network-interface-ids {} \
      --query 'NetworkInterfaces[0].Association.PublicIp' --output text
  TXT
}
