run "apply_stable" {
  command   = apply
  state_key = "upgrade"

  assert {
    condition     = output.phase == "stable" && output.integrity_marker.data.marker_token == "state-key-v1"
    error_message = "The stable state must contain the baseline marker."
  }
}

run "plan_candidate" {
  command   = plan
  state_key = "upgrade"

  module {
    source = "./candidate"
  }

  assert {
    condition = (
      output.phase == "candidate" &&
      output.critical_ids == run.apply_stable.critical_ids &&
      output.integrity_marker == run.apply_stable.integrity_marker
    )
    error_message = "The candidate plan must preserve the baseline IDs and consumer marker."
  }
}

run "apply_candidate" {
  command   = apply
  state_key = "upgrade"

  module {
    source = "./candidate"
  }

  assert {
    condition = (
      output.phase == run.plan_candidate.phase &&
      output.critical_ids == run.apply_stable.critical_ids &&
      output.integrity_marker == run.apply_stable.integrity_marker
    )
    error_message = "The applied candidate must preserve the baseline IDs and consumer marker."
  }
}

run "plan_idempotency" {
  command   = plan
  state_key = "upgrade"

  module {
    source = "./candidate"
  }

  assert {
    condition = (
      output.phase == run.apply_candidate.phase &&
      output.critical_ids == run.apply_candidate.critical_ids &&
      output.integrity_marker == run.apply_candidate.integrity_marker
    )
    error_message = "The post-upgrade plan must preserve the candidate outputs."
  }
}

run "plan_empty_state" {
  command   = plan
  state_key = "independent"

  module {
    source = "./candidate"
  }

  assert {
    condition     = output.phase == "candidate"
    error_message = "The candidate configuration must also plan against a fresh state key."
  }
}
