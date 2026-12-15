run "apply_stable" {
  command   = apply
  state_key = "upgrade"
}

run "reject_candidate_plan" {
  command   = plan
  state_key = "upgrade"

  module {
    source = "./candidate"
  }

  variables {
    reject_plan = true
  }
}

run "skip_candidate_apply" {
  command   = apply
  state_key = "upgrade"

  module {
    source = "./candidate"
  }
}
