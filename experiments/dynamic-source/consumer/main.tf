terraform {
  required_version = ">= 1.15.0, < 2.0.0"
}

variable "ecs_ref" {
  type     = string
  const    = true
  nullable = false

  validation {
    condition     = can(regex("^[0-9a-f]{40}$", var.ecs_ref))
    error_message = "Pin the ECS source to a full Git commit SHA."
  }
}

variable "desired_capacity" {
  type    = number
  default = 2
}

module "ecs_cluster" {
  source = "git::https://github.com/TomasAlric/abc-modules-ecs-cluster.git?ref=${var.ecs_ref}"

  cluster_name      = "ecs-consumer-test"
  capacity_provider = "EC2"
  architecture      = "arm64"
  desired_capacity  = var.desired_capacity
  tags              = { environment = "test" }
}

resource "terraform_data" "consumer_workload_marker" {
  input = {
    cluster_name   = module.ecs_cluster.cluster.name
    marker_token   = "ecs-external-consumer-marker-v1"
    origin_version = "v6.3.1"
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
