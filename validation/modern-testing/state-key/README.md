# Terraform Test with a shared state key

This experiment uses the ECS module from stable release v6.3.1 and the immutable comparison commit `7e2c444168a12fe3a18e28c1f24d67f2723828af`. Both revisions contain the same Terraform configuration. The candidate consumer changes a tag to exercise an in-place update. The two consumer configurations share resource addresses and use only Terraform's built-in provider.

## Run

Use Terraform 1.17.3, Python 3 and Git. The test fixture uses `state_key` from Terraform 1.11.0.

```sh
python3 validation/modern-testing/state-key/run.py /tmp/state-key-evidence
```

The output directory must be new. A local run can set `ECS_LOCAL_REPO` to an existing Git checkout containing both pinned commits. `TERRAFORM_BIN` selects a specific executable. By default the runner installs both revisions via public HTTPS and resolves Terraform on `PATH`.

`summary.json` records Git commit and tree verification, addresses, synthetic IDs, plan action sets, run statuses, and completed destroy nodes. The accompanying files contain Terraform's JSON events, JUnit XML, and teardown traces. Terraform can install repeated module sources by copying the first checkout and omitting dotfiles. The runner checks every copy against the Git tree, including executable modes, and records any dotfiles omitted by Terraform.

## Layout

| Case | Evidence |
| --- | --- |
| Upgrade | One key shares baseline state across a separate candidate module. The candidate plan updates two built-in resources in place. The applied candidate preserves all five addresses and IDs and the consumer marker. A post-apply plan has five no-op actions. |
| Isolation | A candidate plan with a different state key proposes five creates. |
| Plan failure | After applying the baseline, a candidate validation fails. The following apply is skipped and teardown destroys the five baseline resources. |
| Partial apply failure | A new built-in resource fails a postcondition after it receives an ID. The following plan is skipped and teardown destroys all six resources. |
| Replanning | The candidate plan's tag differs from the tag in the later apply state. This confirms that the later apply generates a fresh plan from its own inputs. |
| Persistence | Terraform 1.17.3 rejects both the test-run backend block and `skip_cleanup` as experimental. |

## Relationship to Day 2

Use `state_key` for bounded synthetic upgrade tests, including assertion and cleanup coverage. Each test file owns its state in memory. The verbose JSON emits resource snapshots and a representation of plan changes. The CLI keeps backend lineage, serial, and a saved executable plan available through the existing Day 2 executor.

Keep the Day 2 executor for policy v4 certification. It analyzes the saved plan before apply, applies that saved artifact, and checks lineage, IDs, and cleanup against the persisted local state. Terraform Test independently calculates a plan in each apply run, as demonstrated by the changed-input case and by the 1.17.3 source. [Terraform Test apply implementation](https://github.com/hashicorp/terraform/blob/v1.17.3/internal/moduletest/graph/apply.go#L23-L59)

Evaluate future integration with external runtime checks using a workflow that can keep the candidate environment available between apply and destroy. Terraform Test runs teardown within the same process. Use the external executor for standalone runtime checks and recovery from interrupted jobs that require retained state. Native cleanup in these tests covers normal completion, a failed plan, and an apply with partial state. Durable backend state, retention across process exits, and automatic recovery require separate qualification. [Terraform Test state management](https://developer.hashicorp.com/terraform/cli/commands/test#state-management), [Terraform Test run syntax](https://developer.hashicorp.com/terraform/language/tests#run-blocks), [Terraform 1.11.0 changelog](https://github.com/hashicorp/terraform/blob/v1.11.0/CHANGELOG.md)
