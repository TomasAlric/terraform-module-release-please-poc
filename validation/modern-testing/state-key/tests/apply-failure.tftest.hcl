run "apply_stable" {
  command   = apply
  state_key = "upgrade"
}

run "fail_during_candidate_apply" {
  command   = apply
  state_key = "upgrade"

  module {
    source = "./candidate"
  }

  variables {
    fail_after_apply = true
  }
}

run "skip_idempotency" {
  command   = plan
  state_key = "upgrade"

  module {
    source = "./candidate"
  }
}
