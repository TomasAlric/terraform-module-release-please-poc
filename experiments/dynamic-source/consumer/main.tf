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

variable "profile" {
  type = object({
    cluster_name         = string
    capacity_provider    = optional(string)
    bottlerocket_version = optional(string)
    architecture         = optional(string)
    desired_capacity     = optional(number)
    min_size             = optional(number)
    max_size             = optional(number)
    container_insights   = optional(bool)
    tags                 = optional(map(string))
  })
  default = null
}

variable "origin_version" {
  type    = string
  default = "v6.3.1"
}

module "ecs_cluster" {
  source = "git::https://github.com/TomasAlric/abc-modules-ecs-cluster.git?ref=${var.ecs_ref}"

  cluster_name         = var.profile == null ? "ecs-consumer-test" : var.profile.cluster_name
  capacity_provider    = var.profile == null ? "EC2" : var.profile.capacity_provider
  architecture         = var.profile == null ? "arm64" : var.profile.architecture
  desired_capacity     = var.profile == null ? var.desired_capacity : var.profile.desired_capacity
  tags                 = var.profile == null ? { environment = "test" } : var.profile.tags
  bottlerocket_version = try(var.profile.bottlerocket_version, null)
  min_size             = try(var.profile.min_size, null)
  max_size             = try(var.profile.max_size, null)
  container_insights   = try(var.profile.container_insights, null)
}

resource "terraform_data" "consumer_workload_marker" {
  input = {
    cluster_name   = module.ecs_cluster.cluster.name
    marker_token   = "ecs-external-consumer-marker-v1"
    origin_version = var.origin_version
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
