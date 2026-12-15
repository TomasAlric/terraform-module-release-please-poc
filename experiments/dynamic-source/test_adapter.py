#!/usr/bin/env python3
"""Exercise the opt-in consumer via the kit interface and compare the historical replay."""

import argparse
import copy
import fcntl
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile

import adapter
from run import (
    ANALYZER, CANDIDATE as EXECUTOR, CRITICAL, ECS, HERE, HISTORICAL_CANDIDATE as TARGET,
    HISTORICAL_STABLE as BASE, MISSING_COMMIT, Runner, digest, environment, legacy,
    read_json, require, write_json,
)

KIT = HERE.parents[1] / "kit"
REPOSITORY = "TomasAlric/abc-modules-ecs-cluster"
GATE = runpy.run_path(str(KIT / "certification/aggregate-gate.py"))["evaluate"]


def historical_request(runner, executor, version):
    """Replay the reviewed fixture coordinates. Reuse the ECS validator for the official release."""
    runner.git(executor, "init", "--quiet")
    runner.git(executor, "fetch", "--quiet", "--no-tags", "--depth=1", ECS, EXECUTOR.commit)
    runner.git(executor, "checkout", "--quiet", "--detach", "FETCH_HEAD")
    require(runner.git(executor, "rev-parse", "HEAD") == EXECUTOR.commit
            and runner.git(executor, "rev-parse", "HEAD^{tree}") == EXECUTOR.tree, "Executor drift")
    runner.git(executor, "fetch", "--quiet", "--no-tags", "--depth=1", ECS, "refs/tags/v6.2.1")
    require(runner.git(executor, "rev-parse", "FETCH_HEAD^{commit}") == BASE.commit
            and runner.git(executor, "rev-parse", "FETCH_HEAD^{tree}") == BASE.tree, "Stable tag drift")
    for target, url in (
        ("release.json", f"https://api.github.com/repos/{REPOSITORY}/releases/tags/v6.2.1"),
        ("proof.json", f"https://github.com/{REPOSITORY}/releases/download/v6.2.1/certification.json"),
    ):
        runner.command(executor, "curl", "-q", "-fsSL", "--retry", "3", "-o", target, url)
    runner.command(executor, "node", "-e", """
        require('./scripts/release/baseline.cjs').validateBaseline(
          require('./release.json'), null, require('./proof.json'), ...process.argv.slice(1));
    """, REPOSITORY, "v6.2.1", BASE.commit, BASE.tree)
    return {
        "schema": 1, "adapter": "ecs", "scope": "historical-replay",
        "repository": REPOSITORY, "repository_url": ECS.removesuffix(".git"),
        "stable": {"tag": "v6.2.1", "source": BASE.source, "commit": BASE.commit, "tree": BASE.tree},
        "candidate": {"ref": TARGET.commit, "source": TARGET.source, "commit": TARGET.commit, "tree": TARGET.tree},
        "tree": TARGET.tree, "tested": TARGET.commit, "terraform_version": version,
        "workflow": {"run_id": int(os.environ.get("GITHUB_RUN_ID", 0)),
                     "attempt": int(os.environ.get("GITHUB_RUN_ATTEMPT", 1))},
        "matrix": [
            {"id": key, "job": key, "required": required,
             "parameters": {"consumer": "dynamic-sha", "contract": "compatible", "provisions": True}}
            for key, required in adapter.REQUIRED.items()
        ],
    }


class FaultRunner(Runner):
    """Inject a failed download, a real replacement or a contended state lock in temporary workspaces."""

    def __init__(self, env, fault):
        super().__init__(env)
        self.fault = fault
        self.apply_count = 0
        self.failed_destroys = 0
        self.destroyed = False
        self.baseline_sha = None

    def command(self, directory, *args, **options):
        result = super().command(directory, *args, **options)
        if self.fault == "tampered_plan" and str(ANALYZER) in args:
            with (directory / "historical-upgrade.tfplan").open("ab") as binary:
                binary.write(b"test")
        return result

    def tf(self, directory, command, *args, **options):
        state = directory / "terraform.tfstate"
        if command == "init" and "-upgrade" in args and self.baseline_sha is None:
            self.baseline_sha = digest(state.read_bytes())
            if self.fault == "missing_ref":
                path = directory / "consumer.auto.tfvars.json"
                write_json(path, {**read_json(path), "ecs_ref": MISSING_COMMIT})
        if command == "plan" and "-out=historical-upgrade.tfplan" in args and self.fault == "replace":
            args += (f"-replace={CRITICAL[0]}",)
        if command == "apply":
            self.apply_count += 1
        if command == "destroy" and self.fault != "cleanup":
            # Even a broken probe must allow cleanup. Assert this observation afterwards.
            self.preserved = digest(state.read_bytes()) == self.baseline_sha
        if (command == "apply" and self.apply_count == 2 and self.fault == "apply"
                or command == "destroy" and self.fault == "cleanup" and not self.failed_destroys):
            if command == "destroy":
                self.failed_destroys += 1
            with state.open("r+") as lock:
                # Terraform 1.17.3 uses POSIX F_SETLK. flock(2) is independent on Linux.
                fcntl.lockf(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return super().tf(directory, command, *args, **options)
        result = super().tf(directory, command, *args, **options)
        if command == "destroy":
            self.destroyed = not read_json(state)["resources"]
        return result


def check_failures(runner, request, output, jobs):
    invalid = copy.deepcopy(request)
    invalid["candidate"]["source"] = "git::https://example.invalid/untrusted"
    try:
        adapter.validate_request(invalid, "upgrade", request["terraform_version"])
    except RuntimeError as exc:
        require("Unreviewed candidate" in str(exc), str(exc))
    else:
        raise RuntimeError("Accepted an unexpected candidate origin")
    mandatory = copy.deepcopy(request)
    mandatory["matrix"][0]["required"] += ["contracts", "runtime"]
    gate = GATE(mandatory, {"prepare": "success", "jobs": jobs}, "replay-only")
    require(gate["result"] == "FAIL" and any("runtime" in msg for msg in gate["failures"]),
            "Replay incorrectly satisfied mandatory validations")
    outcomes = {"unreviewed_origin": "REJECTED", "missing_mandatory": gate["failures"]}
    for fault, diagnostic in (
        ("missing_ref", "Failed to download module"),
        ("replace", "CRITICAL_REPLACE_BLOCKED"),
        ("tampered_plan", "Saved plan bytes changed"),
        ("apply", "Error acquiring the state lock"),
        ("cleanup", "Error acquiring the state lock"),
    ):
        path = output / f"{fault}.json"
        probe = FaultRunner(runner.env, fault)
        try:
            adapter.execute(probe, request, "upgrade", path)
        except RuntimeError as exc:
            require(diagnostic in str(exc), f"Unexpected {fault} diagnostic: {exc}")
        else:
            raise RuntimeError(f"Unexpected success for {fault}")
        reports = read_json(path)
        require(reports[0]["checks"]["upgrade"] == "FAIL" and probe.destroyed,
                f"{fault} did not fail closed and clean up")
        if fault != "cleanup":
            require(probe.preserved, "Failure altered the baseline state")
        expected_count = 2 if fault in ("apply", "cleanup") else 1
        require(probe.apply_count == expected_count, "Unexpected number of apply attempts")
        negative = {**jobs, "upgrade": {"result": "failure", "reports": reports}}
        gate = GATE(request, {"prepare": "success", "jobs": negative}, "replay-only")
        require(gate["result"] == "FAIL", f"Gate accepted {fault}")
        outcomes[fault] = {"diagnostic": diagnostic, "gate": gate["result"], "cleanup": reports[0]["cleanup"],
                           "applies_attempted": probe.apply_count, "failed_destroys": probe.failed_destroys}
    return outcomes


def replay(output):
    output.mkdir(parents=True)
    runner = Runner(environment(Path(os.devnull), {}))
    version = json.loads(runner.tf(output, "version", "-json"))["terraform_version"]
    require(version in ("1.6.6", "1.17.3"), "Use either CLI from the reviewed test matrix")
    with tempfile.TemporaryDirectory(prefix="adapter-replay-") as tmp:
        work = Path(tmp)
        executor = work / "executor"
        executor.mkdir()
        request = historical_request(runner, executor, version)
        parameters = request["matrix"][0]["parameters"]
        route = adapter.select_adapter(version, parameters)
        require(adapter.select_adapter(version, {}) == "legacy", "Unexpected default")
        require(adapter.select_adapter(version, {**parameters, "contract": "migration"}) == "legacy-migration",
                "Consumer migration must stay on the legacy path")
        summary = {"terraform": version, "selected": route, "scope": "historical-replay"}
        summary["legacy"] = legacy(
            runner, work / "legacy", output / "legacy", stable=BASE, candidate=TARGET,
            stable_ref=BASE.commit, release_type="MINOR", scripts_directory=executor,
        )
        day2 = read_json(output / "legacy/legacy-day2.json")
        defaults, = (entry for entry in day2["scenarios"] if entry["scenario"] == "defaults")
        require(defaults["impact"] == {"create": 0, "update": 1, "replace": 0, "delete": 0, "no_op": 4},
                "Unexpected legacy impact")
        summary["legacy_defaults"] = defaults["impact"]
        summary["legacy_total"] = day2["upgrade_impact"]
        external = day2["external_consumer"]
        require(external["same_state_lineage_preserved"] and all(external[field] == "PASS" for field in (
            "result", "critical_resource_preservation", "post_upgrade_idempotency", "cleanup",
        )), "External consumer failed historical equivalence")
        if version == "1.17.3":
            require(route == "dynamic-sha", "Opt-in path unavailable")
            request_path = work / "request.json"
            write_json(request_path, request)
            jobs = {}
            for scenario in request["matrix"]:
                key = scenario["id"]
                path = output / f"{key}.json"
                subprocess.run(["bash", KIT / "adapters/run.sh", "ecs", request_path, key,
                                HERE / "adapter.py", path], check=True)
                jobs[key] = {"result": "success", "reports": read_json(path)}
            gate = GATE(request, {"prepare": "success", "jobs": jobs}, "replay-only")
            require(gate["result"] == "PASS", str(gate["failures"]))
            result = read_json(output / "upgrade.observations.json")["upgrade"]
            impact = result["approved_impact"]
            no_op = sum(entry["action"] == "no_op" for entry in impact["resources"])
            require({**gate["upgrade_impact"], "no_op": no_op} == defaults["impact"],
                    "Dynamic and legacy impacts differ")
            summary["scoped_gate"] = gate["result"]
            summary["dynamic"] = {
                "fresh": list(read_json(output / "fresh.observations.json")),
                "from": result["stable_downloaded"], "to": result["candidate_downloaded"],
                "impact": {**gate["upgrade_impact"], "no_op": no_op},
                "hcl_sha256": result["same_root_hcl_sha256"],
                "changed_fields": result["changed_consumer_fields"],
                "binary_approved": result["approved_binary_plan_sha256"],
                "binary_applied": result["applied_binary_plan_sha256"],
                "lineage": jobs["upgrade"]["reports"][0]["state_lineage"],
                "preserved_ids": len(result["state_before"]["resource_ids_sha256"]),
                "idempotency_exit": result["idempotency_exit_code"],
                "remaining": result["resources_remaining_after_destroy"],
            }
            summary["negative"] = check_failures(runner, request, output, jobs)
        else:
            require(route == "legacy-cli", "Expected explicit 1.6.6 fallback")
        write_json(output / "summary.json", summary)
        print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    replay(parser.parse_args().output.resolve())
