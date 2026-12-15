terraform {
  required_version = ">= 1.11.0, < 2.0.0"
}

module "cluster" {
  source       = "git::https://github.com/TomasAlric/abc-modules-ecs-cluster.git?ref=afb280745bc423bc07b5032e0f936b983d430fe3"
  cluster_name = "state-key-upgrade"
  tags         = { phase = "stable" }
}

resource "terraform_data" "data_integrity_marker" {
  input = {
    cluster_name = module.cluster.cluster.name
    marker_token = "state-key-v1"
  }
}

output "critical_ids" {
  value = module.cluster.critical_ids
}

output "integrity_marker" {
  value = {
    id   = terraform_data.data_integrity_marker.id
    data = terraform_data.data_integrity_marker.output
  }
}

output "phase" {
  value = module.cluster.cluster.tags.phase
}
