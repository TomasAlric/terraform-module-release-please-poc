terraform {
  required_version = ">= 1.6.6, < 2.0.0"
}

module "ecs_cluster" {
  source = "git::https://github.com/TomasAlric/abc-modules-ecs-cluster.git?ref=v6.2.0"

  cluster_name      = "ecs-consumer-test"
  capacity_provider = "EC2"
  architecture      = "arm64"
  desired_capacity  = 2

  tags = {
    environment = "test"
  }
}

resource "terraform_data" "consumer_workload_marker" {
  input = {
    cluster_name   = module.ecs_cluster.cluster.name
    marker_token   = "ecs-external-consumer-marker-v1"
    origin_version = "v6.2.0"
  }
}

output "cluster" {
  value = module.ecs_cluster.cluster
}

output "critical_ids" {
  value = module.ecs_cluster.critical_ids
}

output "workload_marker" {
  value = terraform_data.consumer_workload_marker.output
}
