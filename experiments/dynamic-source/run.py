#!/usr/bin/env python3
"""Run an experimental ECS dynamic-source consumer and replay existing Day 0/2 scripts."""

import argparse
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
ANALYZER = HERE.parents[1] / "kit/certification/analyze-plan.py"
ECS = "https://github.com/TomasAlric/abc-modules-ecs-cluster.git"
FRAMEWORK = "https://github.com/TomasAlric/terraform-module-release-please-poc.git"
STABLE_TAG = "v6.3.1"
PROVIDER = "terraform.io/builtin/terraform"
CRITICAL = (
    "module.ecs_cluster.terraform_data.ecs_cluster",
    "module.ecs_cluster.terraform_data.capacity_provider",
    "terraform_data.consumer_workload_marker",
)
RESOURCES = set(CRITICAL) | {
    "module.ecs_cluster.terraform_data.node_group",
    "module.ecs_cluster.terraform_data.cluster_metadata",
}


@dataclass(frozen=True)
class Revision:
    commit: str
    tree: str

    @property
    def source(self):
        return f"git::{ECS}?ref={self.commit}"


STABLE = Revision(
    "afb280745bc423bc07b5032e0f936b983d430fe3",
    "ec96ef65b0d5f41c5ba9ee1ab1dd69c8f4ad41a3",
)
CANDIDATE = Revision(
    "7e2c444168a12fe3a18e28c1f24d67f2723828af",
    "57df42f6b4857e960d8caaa03bf828e85af39dca",
)
HISTORICAL_STABLE = Revision(
    "1c1b16f8d3a75f46632a154a2abda26022aa6b1e",
    "887d931123bcdd1975991240d53a9df9fab61e8b",
)
HISTORICAL_CANDIDATE = Revision(
    "65cf32dc21790f16a023fcfdf5f31845f2aa39c2",
    "d0d061ea6408b2f65564937ff20658af8f7e8fcc",
)
MISSING_COMMIT = "f" * 40
LEGACY_CONSUMER = "afd4d182d36f1bef06d1fce4e5c4d56fdf4035f5"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def environment(cli_config, mirrors):
    env = {key: os.environ[key] for key in ("PATH", "TMPDIR", "LANG") if key in os.environ}
    env.update(
        TF_IN_AUTOMATION="true",
        TF_CLI_CONFIG_FILE=str(cli_config),
        CHECKPOINT_DISABLE="1",
        GIT_CONFIG_NOSYSTEM="1",
        GIT_CONFIG_GLOBAL=os.devnull,
        GIT_TERMINAL_PROMPT="0",
        AWS_EC2_METADATA_DISABLED="true",
        PYTHONDONTWRITEBYTECODE="1",
    )
    env["GIT_CONFIG_COUNT"] = str(len(mirrors))
    for index, (remote, mirror) in enumerate(mirrors.items()):
        env[f"GIT_CONFIG_KEY_{index}"] = f"url.{mirror.resolve(strict=True).as_uri()}.insteadOf"
        env[f"GIT_CONFIG_VALUE_{index}"] = remote
    return env


class Runner:
    def __init__(self, env):
        self.env = env

    def command(self, directory, *args, expected=0, log=None):
        result = subprocess.run(args, cwd=directory, env=self.env, capture_output=True, text=True)
        if log:
            log.write_text(result.stdout + result.stderr, encoding="utf-8")
        require(
            result.returncode == expected,
            f"{args[:2]} returned {result.returncode}, expected {expected}\n{result.stdout}{result.stderr}",
        )
        return result.stdout, result.stderr

    def tf(self, directory, command, *args, **options):
        return self.command(directory, "terraform", command, *args, **options)[0]

    def git(self, directory, *args):
        return self.command(directory, "git", *args)[0].strip()


class Consumer:
    def __init__(self, runner, directory):
        self.runner = runner
        self.directory = directory
        self.config = directory / "main.tf"
        self.inputs = directory / "consumer.auto.tfvars.json"
        self.state = directory / "terraform.tfstate"
        directory.mkdir()
        shutil.copyfile(HERE / "consumer/main.tf", self.config)
        self.config_digest = digest(self.config.read_bytes())
        self.recovery_inputs = None

    def tf(self, command, *args, **options):
        return self.runner.tf(self.directory, command, *args, **options)

    def select(self, ref, desired=2, *, profile=None, origin_version=STABLE_TAG):
        write_json(self.inputs, {"ecs_ref": ref, "desired_capacity": desired,
                                 "profile": profile, "origin_version": origin_version})
        require(digest(self.config.read_bytes()) == self.config_digest, "Consumer HCL changed")

    def init(self, *args, **options):
        return self.tf("init", "-input=false", "-no-color", *args, **options)

    def verify(self, revision):
        installed = read_json(self.directory / ".terraform/modules/modules.json")
        modules = [module for module in installed["Modules"] if module["Key"] == "ecs_cluster"]
        require(len(modules) == 1 and modules[0]["Source"] == revision.source, "Unexpected module source")
        checkout = self.directory / modules[0]["Dir"]
        require(checkout.resolve() == self.directory.resolve() / ".terraform/modules/ecs_cluster"
                and (checkout / ".git").is_dir(), "Expected the consumer's standalone Git module checkout")
        git = self.runner.git
        require(Path(git(checkout, "rev-parse", "--show-toplevel")).resolve() == checkout.resolve(),
                "Module Git resolved outside its checkout")
        observed = {
            "source": modules[0]["Source"],
            "commit": git(checkout, "rev-parse", "HEAD"),
            "tree": git(checkout, "rev-parse", "HEAD^{tree}"),
        }
        require(observed["commit"] == revision.commit and observed["tree"] == revision.tree,
                "Downloaded commit/tree differs from the pinned source")
        require(git(checkout, "config", "--get", "remote.origin.url") == ECS, "Unexpected Git origin")
        require(not git(checkout, "status", "--porcelain", "--ignored"), "Downloaded worktree is dirty")
        provider_schema = json.loads(self.tf("providers", "schema", "-json"))
        require(set(provider_schema["provider_schemas"]) == {PROVIDER}, "Non-builtin provider found")
        self.tf("validate", "-no-color")
        return observed

    def plan(self, name, *args):
        self.tf("plan", "-input=false", "-no-color", f"-out={name}", *args)
        plan = self.directory / name
        planned_digest = digest(plan.read_bytes())
        shown = self.tf("show", "-json", name)
        require(digest(plan.read_bytes()) == planned_digest, "Saved plan changed during JSON export")
        plan_json = self.directory / f"{name}.json"
        plan_json.write_text(shown, encoding="utf-8")
        return plan, plan_json

    def apply(self, plan, approved_sha256):
        require(digest(plan.read_bytes()) == approved_sha256, "Saved plan bytes changed")
        self.tf("apply", "-input=false", "-no-color", plan.name)

    def idempotent(self):
        self.tf("plan", "-input=false", "-no-color", "-detailed-exitcode")

    def snapshot(self, expected_capacity, *, expected_cluster=None):
        state = read_json(self.state)
        output = state["outputs"]["cluster"]["value"]
        expected_cluster = expected_cluster or {
            "name": "ecs-consumer-test", "architecture": "arm64", "capacity_provider": "EC2",
            "desired_capacity": expected_capacity, "tags": {"environment": "test"},
        }
        require(all(output[key] == value for key, value in expected_cluster.items()),
                "Unexpected consumer cluster output")
        ids = {}
        for resource in state["resources"]:
            require(resource["type"] == "terraform_data", "Unexpected resource type in state")
            address = f"{resource['type']}.{resource['name']}"
            if "module" in resource:
                address = f"{resource['module']}.{address}"
            resource_id = resource["instances"][0]["attributes"]["id"]
            require(resource_id, f"Missing state ID for {address}")
            ids[address] = resource_id
        require(set(ids) == RESOURCES, "Unexpected resource inventory")
        require(state["lineage"] and state["serial"] > 0, "Expected a populated state")
        marker = state["outputs"]["workload_marker"]["value"]
        require(marker["marker_token"] == "ecs-external-consumer-marker-v1"
                and marker["origin_version"] == read_json(self.inputs)["origin_version"]
                and marker["cluster_name"] == output["name"], "Workload marker changed")
        critical_ids = state["outputs"]["critical_ids"]["value"]
        require(critical_ids == {"cluster_id": ids[CRITICAL[0]], "capacity_provider_id": ids[CRITICAL[1]]},
                "Critical outputs differ from state IDs")
        return {
            "lineage_sha256": digest(state["lineage"].encode()),
            "serial": state["serial"],
            "resource_ids_sha256": {address: digest(value.encode()) for address, value in ids.items()},
        }

    def destroy(self):
        if not self.state.is_file() or not read_json(self.state)["resources"]:
            return 0
        if self.recovery_inputs is not None:
            self.inputs.write_bytes(self.recovery_inputs)
            self.init("-upgrade")
        self.tf("destroy", "-auto-approve", "-input=false", "-no-color")
        remaining = len(read_json(self.state)["resources"])
        require(remaining == 0, f"Cleanup left {remaining} resources")
        return remaining


def fresh(consumer, revision, *, profile=None, expected_cluster=None, origin_version=STABLE_TAG):
    consumer.select(revision.commit, profile=profile, origin_version=origin_version)
    consumer.init()
    download = consumer.verify(revision)
    plan, _ = consumer.plan("install.tfplan")
    consumer.apply(plan, digest(plan.read_bytes()))
    state = consumer.snapshot(expected_capacity=2, expected_cluster=expected_cluster)
    consumer.idempotent()
    return {
        "result": "PASS",
        "downloaded": download,
        "state": state,
        "idempotency_exit_code": 0,
        "resources_remaining_after_destroy": consumer.destroy(),
    }


def analyze(consumer, plan_json, *, outcome, expected):
    impact_path = plan_json.with_suffix(".impact.json")
    critical_options = [argument for address in CRITICAL for argument in ("--critical-address", address)]
    try:
        consumer.runner.command(
            consumer.directory, sys.executable, str(ANALYZER), "--plan-json", str(plan_json),
            "--output-json", str(impact_path), *critical_options, expected=outcome,
        )
    except RuntimeError as exc:
        # The analyzer writes policy diagnostics to its JSON report, not stdout.
        if impact_path.exists() and read_json(impact_path).get("violations"):
            raise RuntimeError(" ".join(read_json(impact_path)["violations"])) from exc
        raise
    impact = read_json(impact_path)
    require(impact["counts"] == expected, f"Unexpected impact counts: {impact}")
    require({resource["address"] for resource in impact["resources"]} == RESOURCES,
            "Plan address inventory differs from the consumer")
    return impact


def upgrade(consumer, output):
    consumer.select(STABLE.commit)
    consumer.init()
    stable_download = consumer.verify(STABLE)
    baseline_plan, _ = consumer.plan("baseline.tfplan")
    consumer.apply(baseline_plan, digest(baseline_plan.read_bytes()))
    before = consumer.snapshot(expected_capacity=2)
    state_before = digest(consumer.state.read_bytes())

    consumer.recovery_inputs = consumer.inputs.read_bytes()
    consumer.select(MISSING_COMMIT)
    failure = output / "missing-ref.log"
    consumer.init("-upgrade", expected=1, log=failure)
    diagnostic = failure.read_text(encoding="utf-8")
    require(MISSING_COMMIT in diagnostic and "Failed to download module" in diagnostic,
            "Unexpected error for an unknown candidate SHA")
    require(digest(consumer.state.read_bytes()) == state_before, "Invalid init changed the state")
    consumer.inputs.write_bytes(consumer.recovery_inputs)
    consumer.init("-upgrade")
    require(consumer.verify(STABLE) == stable_download, "Stable ref recovery failed")
    consumer.idempotent()
    require(digest(consumer.state.read_bytes()) == state_before, "Recovery touched the state")

    consumer.select(CANDIDATE.commit)
    consumer.init("-upgrade")
    candidate_download = consumer.verify(CANDIDATE)
    consumer.idempotent()  # Switching only the ref has no infrastructure impact for this pair.

    consumer.select(CANDIDATE.commit, desired=3)
    _, rejected_json = consumer.plan("rejected.tfplan", f"-replace={CRITICAL[0]}")
    rejected = analyze(
        consumer, rejected_json, outcome=2,
        expected={"create": 0, "update": 1, "delete": 0, "replace": 1},
    )
    require(rejected["upgrade_authorization"] == "FAIL", "Destructive plan was authorized")
    require(digest(consumer.state.read_bytes()) == state_before, "Analysis changed consumer state")

    plan, plan_json = consumer.plan("upgrade.tfplan")
    binary_sha256 = digest(plan.read_bytes())
    approved = analyze(
        consumer, plan_json, outcome=0,
        expected={"create": 0, "update": 2, "delete": 0, "replace": 0},
    )
    require(approved["upgrade_authorization"] == "PASS", "Upgrade plan was not approved")
    consumer.apply(plan, binary_sha256)
    applied_sha256 = digest(plan.read_bytes())
    require(applied_sha256 == binary_sha256, "Saved plan changed during apply")
    after = consumer.snapshot(expected_capacity=3)
    require(before["lineage_sha256"] == after["lineage_sha256"], "State lineage changed")
    require(before["resource_ids_sha256"] == after["resource_ids_sha256"], "Resource identities changed")
    require(after["serial"] > before["serial"], "In-place apply did not advance the state serial")
    consumer.idempotent()
    consumer.recovery_inputs = None
    return {
        "result": "PASS",
        "stable_downloaded": stable_download,
        "candidate_downloaded": candidate_download,
        "failed_ref_recovery": {
            "ref": MISSING_COMMIT,
            "init_exit_code": 1,
            "same_state_sha256_before_after": state_before,
            "restored_stable": stable_download,
            "retry_with_valid_candidate": "PASS",
        },
        "same_root_hcl_sha256": consumer.config_digest,
        "same_relative_state_path": consumer.state.name,
        "state_before": before,
        "state_after": after,
        "source_only_plan_exit_code": 0,
        "rejected_replacement": rejected,
        "approved_impact": approved,
        "analyzed_plan_json_sha256": digest(plan_json.read_bytes()),
        "approved_binary_plan_sha256": binary_sha256,
        "applied_binary_plan_sha256": applied_sha256,
        "idempotency_exit_code": 0,
        "resources_remaining_after_destroy": consumer.destroy(),
    }


def historical_upgrade(consumer, output, *, stable=HISTORICAL_STABLE, candidate=HISTORICAL_CANDIDATE):
    consumer.select(stable.commit, origin_version=stable.commit)
    consumer.init()
    stable_download = consumer.verify(stable)
    baseline_plan, _ = consumer.plan("historical-baseline.tfplan")
    consumer.apply(baseline_plan, digest(baseline_plan.read_bytes()))
    consumer.idempotent()
    before = consumer.snapshot(expected_capacity=2)
    baseline_inputs = read_json(consumer.inputs)
    state_digest = digest(consumer.state.read_bytes())

    consumer.select(candidate.commit, origin_version=stable.commit)
    candidate_inputs = read_json(consumer.inputs)
    require({**baseline_inputs, "ecs_ref": candidate.commit} == candidate_inputs,
            "The historical upgrade changed inputs other than ecs_ref")
    try:
        consumer.init("-upgrade")
        candidate_download = consumer.verify(candidate)
    except (RuntimeError, OSError, ValueError, KeyError):
        require(digest(consumer.state.read_bytes()) == state_digest, "Candidate init changed state")
        write_json(consumer.inputs, baseline_inputs)
        consumer.init("-upgrade")
        consumer.verify(stable)
        consumer.idempotent()
        require(digest(consumer.state.read_bytes()) == state_digest, "Recovery changed state")
        raise
    plan, plan_json = consumer.plan("historical-upgrade.tfplan")
    plan_digest = digest(plan.read_bytes())
    impact = analyze(
        consumer, plan_json, outcome=0, expected={"create": 0, "update": 1, "delete": 0, "replace": 0},
    )
    require(impact["upgrade_authorization"] == "PASS", "Historical plan was not approved")
    node_group = "module.ecs_cluster.terraform_data.node_group"
    planned_change, = (
        resource["change"] for resource in read_json(plan_json)["resource_changes"]
        if resource["address"] == node_group
    )
    before_input = planned_change["before"]["input"]
    after_input = planned_change["after"]["input"]
    window = "sun:03:00-sun:04:00"
    require(planned_change["actions"] == ["update"]
            and "maintenance_window" not in before_input
            and {**before_input, "maintenance_window": window} == after_input,
            "Expected only the default maintenance window to be added to the node group")
    require(digest(consumer.state.read_bytes()) == state_digest, "Planning changed the historical state")
    plan_evidence = output / "historical-upgrade-plan.json"
    shutil.copyfile(plan_json, plan_evidence)
    consumer.apply(plan, plan_digest)
    applied_digest = digest(plan.read_bytes())
    require(applied_digest == plan_digest, "Historical plan changed during apply")
    after = consumer.snapshot(expected_capacity=2)
    require(before["lineage_sha256"] == after["lineage_sha256"], "Historical state lineage changed")
    require(before["resource_ids_sha256"] == after["resource_ids_sha256"], "Historical resource identities changed")
    require(after["serial"] > before["serial"], "Historical update did not advance the state serial")
    applied_root = json.loads(consumer.tf("show", "-json"))["values"]["root_module"]
    applied_resource, = (
        resource for module in applied_root["child_modules"] for resource in module["resources"]
        if resource["address"] == node_group
    )
    require(applied_resource["values"]["input"] == after_input,
            "Applied node group differs from the reviewed plan")
    consumer.idempotent()
    return {
        "result": "PASS",
        "stable_downloaded": stable_download,
        "candidate_downloaded": candidate_download,
        "changed_consumer_fields": ["ecs_ref"],
        "inputs_before": baseline_inputs,
        "inputs_after": candidate_inputs,
        "same_root_hcl_sha256": consumer.config_digest,
        "same_relative_state_path": consumer.state.name,
        "state_before": before,
        "state_after": after,
        "functional_change": {"address": node_group, "input_before": before_input, "input_after": after_input},
        "approved_impact": impact,
        "analyzed_plan_json_sha256": digest(plan_evidence.read_bytes()),
        "approved_binary_plan_sha256": plan_digest,
        "applied_binary_plan_sha256": applied_digest,
        "idempotency_exit_code": 0,
        "resources_remaining_after_destroy": consumer.destroy(),
    }


def legacy(runner, directory, output, *, stable=STABLE, candidate=CANDIDATE, stable_ref=STABLE_TAG,
           release_type="PATCH", scripts_directory=None):
    directory.mkdir()
    output.mkdir(exist_ok=True)
    runner.git(directory, "init", "--quiet")
    runner.git(directory, "fetch", "--quiet", "--no-tags", "--depth=1", ECS, stable_ref)
    require(runner.git(directory, "rev-parse", "FETCH_HEAD^{commit}") == stable.commit
            and runner.git(directory, "rev-parse", "FETCH_HEAD^{tree}") == stable.tree,
            "Legacy baseline reference does not resolve to the pinned Git object")
    runner.git(directory, "fetch", "--quiet", "--no-tags", "--depth=1", ECS, candidate.commit)
    runner.git(directory, "checkout", "--quiet", "--detach", "FETCH_HEAD")
    require(runner.git(directory, "rev-parse", "HEAD") == candidate.commit, "Wrong legacy checkout")
    require(runner.git(directory, "rev-parse", "HEAD^{tree}") == candidate.tree, "Wrong legacy tree")

    reports = {}
    for day, extra in (
        ("day0-stable", (stable.commit,)),
        ("day0-candidate", (candidate.commit,)),
        ("day2", (stable_ref, candidate.commit, release_type, "false", "true")),
    ):
        report_path = output / f"legacy-{day}.json"
        checkout_ref = stable.commit if day == "day0-stable" else candidate.commit
        if day in {"day0-stable", "day0-candidate"}:
            runner.git(directory, "fetch", "--quiet", "--no-tags", "--depth=1", ECS, checkout_ref)
            runner.git(directory, "checkout", "--quiet", "--detach", "FETCH_HEAD")
        script = "run-day2.sh" if day == "day2" else "run-day0.sh"
        runner.command(directory, "bash", str((scripts_directory or directory) / "scripts/certify" / script),
                       *extra, str(report_path), ECS,
                       log=output / f"legacy-{day}.log")
        report = read_json(report_path)
        require(report["result"] == "PASS" and report["cleanup"] == "PASS", f"Legacy {day} failed")
        reports[day] = report
    external = reports["day2"]["external_consumer"]
    require(external["consumer_commit_sha"] == LEGACY_CONSUMER,
            "Legacy consumer commit changed")
    require((external["origin_commit_sha"], external["origin_tree_sha"],
             external["target_commit_sha"], external["target_tree_sha"])
            == (stable.commit, stable.tree, candidate.commit, candidate.tree),
            "Legacy consumer installed different Git objects")
    require({scenario["scenario"] for scenario in reports["day2"]["scenarios"]}
            == {"defaults", "fargate_custom", "historical_v6_1_1"}, "Missing historical scenarios")
    return {
        day: {"result": report["result"], "scenarios": [item["scenario"] for item in report["scenarios"]]}
        for day, report in reports.items()
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--legacy-only", action="store_true")
    parser.add_argument("--ecs-mirror", type=Path)
    parser.add_argument("--consumer-mirror", type=Path)
    args = parser.parse_args()
    if (args.ecs_mirror is None) != (args.consumer_mirror is None):
        parser.error("Specify both local mirrors or neither")
    mirrors = {ECS: args.ecs_mirror, FRAMEWORK: args.consumer_mirror} if args.ecs_mirror else {}
    output = args.output.resolve()
    output.mkdir(parents=True)
    report = {"scope": "experiment", "git_transport": "local_mirrors" if mirrors else "public_https"}
    with tempfile.TemporaryDirectory(prefix="dynamic-ecs-") as temp:
        work = Path(temp)
        config = work / "terraform.rc"
        config.touch()
        runner = Runner(environment(config, mirrors))
        report["terraform"] = json.loads(runner.tf(work, "version", "-json"))["terraform_version"]
        try:
            if not args.legacy_only:
                report["dynamic"] = {}
                for scenario, revision in (("fresh_stable", STABLE), ("fresh_candidate", CANDIDATE),
                                           ("in_place_upgrade", None)):
                    consumer = Consumer(runner, work / scenario)
                    try:
                        result = fresh(consumer, revision) if revision else upgrade(consumer, output)
                        report["dynamic"][scenario] = result
                    finally:
                        consumer.destroy()
                historical = Consumer(runner, work / "historical-upgrade")
                try:
                    report["dynamic"]["historical_source_only_upgrade"] = historical_upgrade(historical, output)
                finally:
                    historical.destroy()
            report["legacy"] = legacy(runner, work / "legacy", output)
            report["legacy_historical"] = legacy(
                runner, work / "legacy-historical", output / "historical-legacy",
                stable=HISTORICAL_STABLE, candidate=HISTORICAL_CANDIDATE, stable_ref=HISTORICAL_STABLE.commit,
                release_type="MINOR", scripts_directory=work / "legacy",
            )
            historical_day2 = read_json(output / "historical-legacy/legacy-day2.json")
            defaults, = (item for item in historical_day2["scenarios"] if item["scenario"] == "defaults")
            require(defaults["impact"] == {"create": 0, "update": 1, "replace": 0, "delete": 0, "no_op": 4},
                    "Legacy defaults did not reproduce the source-only impact")
            report["legacy_historical"]["day2"]["defaults_impact"] = defaults["impact"]
            report["result"] = "PASS"
        except (RuntimeError, OSError, ValueError, KeyError) as exc:
            report["result"] = "FAIL"
            report["error"] = str(exc)
            raise
        finally:
            write_json(output / "dynamic-source.json", report)
    print(f"PASS Terraform {report['terraform']} {output / 'dynamic-source.json'}")


if __name__ == "__main__":
    main()
