run "apply_stable" {
  command   = apply
  state_key = "upgrade"
}

run "plan_candidate" {
  command   = plan
  state_key = "upgrade"

  module {
    source = "./candidate"
  }
}

run "apply_with_changed_input" {
  command   = apply
  state_key = "upgrade"

  module {
    source = "./candidate"
  }

  variables {
    phase = "different-from-plan"
  }

  assert {
    condition = (
      output.phase == "different-from-plan" &&
      output.phase != run.plan_candidate.phase &&
      output.critical_ids == run.apply_stable.critical_ids
    )
    error_message = "This probe requires the later apply to use different input than the inspected plan."
  }
}
