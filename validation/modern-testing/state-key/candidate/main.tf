variable "phase" {
  type    = string
  default = "candidate"
}

variable "reject_plan" {
  type    = bool
  default = false

  validation {
    condition     = !var.reject_plan
    error_message = "Injected candidate planning failure."
  }
}

variable "fail_after_apply" {
  type    = bool
  default = false
}

module "cluster" {
  source       = "git::https://github.com/TomasAlric/abc-modules-ecs-cluster.git?ref=7e2c444168a12fe3a18e28c1f24d67f2723828af"
  cluster_name = "state-key-upgrade"
  tags         = { phase = var.phase }
}

resource "terraform_data" "data_integrity_marker" {
  input = {
    cluster_name = module.cluster.cluster.name
    marker_token = "state-key-v1"
  }
}

resource "terraform_data" "partial_apply_probe" {
  count = var.fail_after_apply ? 1 : 0
  input = terraform_data.data_integrity_marker.id

  depends_on = [module.cluster]

  lifecycle {
    postcondition {
      condition     = self.id == ""
      error_message = "Injected candidate failure after the probe received an ID."
    }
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
