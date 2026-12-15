#!/usr/bin/env python3
"""Opt-in ECS consumer for the reviewed historical replay. No release writer."""

import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

from run import (
    Consumer, ECS, HISTORICAL_CANDIDATE, HISTORICAL_STABLE, Revision, Runner,
    digest, environment, fresh, historical_upgrade, read_json, require, write_json,
)


DEFAULTS = {
    "name": "consumer-day0-defaults", "capacity_provider": "EC2", "architecture": "x86_64",
    "bottlerocket_version": "1.24.0", "desired_capacity": 2, "min_size": 1, "max_size": 4,
    "container_insights": True, "tags": {},
}
CUSTOM = {
    "cluster_name": "consumer-day0-custom", "capacity_provider": "FARGATE_SPOT",
    "architecture": "amd64", "bottlerocket_version": "1.25.0+build.1", "desired_capacity": 3,
    "min_size": 1, "max_size": 6, "container_insights": True,
    "tags": {"environment": "certification", "phase": "day0"},
}
CUSTOM_EXPECTED = {
    "name": "consumer-day0-custom", "capacity_provider": "FARGATE_SPOT", "architecture": "x86_64",
    "bottlerocket_version": "1.25.0+build.1", "desired_capacity": 3, "min_size": 1, "max_size": 6,
    "container_insights": True, "tags": {"environment": "certification", "phase": "day0"},
}
CHECKS = ("contracts", "fresh_installation", "upgrade", "plan_policy",
          "critical_preservation", "idempotency", "runtime")
REQUIRED = {
    "fresh": ["fresh_installation", "idempotency"],
    "upgrade": ["upgrade", "plan_policy", "critical_preservation", "idempotency"],
}


def select_adapter(version, parameters):
    """Route before init, never retry a failed upgrade with a different executor."""
    if parameters.get("consumer") != "dynamic-sha":
        return "legacy"
    if parameters.get("contract") != "compatible":
        return "legacy-migration"
    if version != "1.17.3":
        return "legacy-cli"
    return "dynamic-sha"


def validate_request(request, scenario_id, terraform_version):
    require(request["schema"] == 1 and request["adapter"] == "ecs"
            and request["scope"] == "historical-replay"
            and request["repository"] == "TomasAlric/abc-modules-ecs-cluster"
            and request["repository_url"] + ".git" == ECS, "Unexpected replay request or origin")
    require(request["workflow"]["run_id"] == int(os.environ.get("GITHUB_RUN_ID", 0))
            and request["workflow"]["attempt"] == int(os.environ.get("GITHUB_RUN_ATTEMPT", 1)),
            "Run or attempt changed")
    scenario, = (item for item in request["matrix"] if item["id"] == scenario_id)
    require(scenario["job"] == scenario_id and scenario["required"] == REQUIRED[scenario_id]
            and scenario["parameters"]["provisions"] is True,
            "Incompatible certification contract")
    route = select_adapter(terraform_version, scenario["parameters"])
    require(terraform_version == request["terraform_version"] and route == "dynamic-sha",
            f"Incompatible consumer or CLI. Run the reviewed fallback: {route}")
    # The replay allowlist is deliberately smaller than the operational adapter contract.
    for key, approved in (("stable", HISTORICAL_STABLE), ("candidate", HISTORICAL_CANDIDATE)):
        data = request[key]
        require(data["commit"] == approved.commit and data["tree"] == approved.tree
                and data["source"] == approved.source, f"Unreviewed {key} commit, tree or source")
    require(request["tree"] == request["candidate"]["tree"]
            and request["tested"] == request["candidate"]["commit"]
            and request["candidate"]["ref"] == request["candidate"]["commit"]
            and request["stable"]["tag"] == "v6.2.1", "Unexpected historical coordinates")
    return scenario


def execute(runner, request, scenario_id, output):
    version = json.loads(runner.tf(output.parent, "version", "-json"))["terraform_version"]
    scenario = validate_request(request, scenario_id, version)
    stable = Revision(request["stable"]["commit"], request["stable"]["tree"])
    candidate = Revision(request["candidate"]["commit"], request["candidate"]["tree"])
    checks = {key: "NOT_RUN" if key in scenario["required"] else "NOT_APPLICABLE" for key in CHECKS}
    report = {
        "id": scenario_id, "parameters": scenario["parameters"], "candidate": request["candidate"],
        "producer": {**request["workflow"], "job": scenario["job"]},
        "checks": checks, "cleanup": {"status": "UNKNOWN"},
    }
    workspace = Path(tempfile.mkdtemp(prefix="ecs-consumer-"))
    consumers = []
    observations = {}
    try:
        if scenario_id == "fresh":
            for name, profile, expected in (
                ("fresh_defaults", {"cluster_name": DEFAULTS["name"]}, DEFAULTS),
                ("fresh_custom", CUSTOM, CUSTOM_EXPECTED),
            ):
                consumer = Consumer(runner, workspace / name)
                consumers.append(consumer)
                observations[name] = fresh(consumer, candidate, profile=profile, expected_cluster=expected,
                                           origin_version=candidate.commit)
            report["downloaded"] = {"candidate": request["candidate"]}
        else:
            consumer = Consumer(runner, workspace / "upgrade")
            consumers.append(consumer)
            result = historical_upgrade(consumer, workspace, stable=stable, candidate=candidate)
            observations["upgrade"] = result
            before, after = result["state_before"], result["state_after"]
            report["downloaded"] = {"candidate": request["candidate"], "stable": request["stable"]}
            report["state_lineage"] = {"before": before["lineage_sha256"], "after": after["lineage_sha256"]}
            report["critical_resources"] = [
                {"address": address, "before": identity, "after": after["resource_ids_sha256"][address]}
                for address, identity in before["resource_ids_sha256"].items()
            ]
            report["plan"] = {"before_apply": True, "counts": result["approved_impact"]["counts"],
                              "sha256": result["approved_binary_plan_sha256"]}
        for key in scenario["required"]:
            checks[key] = "PASS"
    except (RuntimeError, OSError, KeyError, ValueError) as exc:
        checks[scenario["required"][0]] = "FAIL"
        report["reason"] = str(exc).splitlines()[0]
        observations["failure"] = report["reason"]
        if scenario_id == "upgrade" and "CRITICAL_REPLACE_BLOCKED" in report["reason"]:
            checks["plan_policy"] = checks["critical_preservation"] = "FAIL"
        raise
    finally:
        try:
            # On failure this retries cleanup once without converting the failed case to PASS.
            remaining = [consumer.destroy() for consumer in consumers]
            report["cleanup"] = {"status": "DESTROYED", "remaining": sum(remaining),
                                 "inventory_sha256": digest(json.dumps(remaining).encode())}
            shutil.rmtree(workspace)
        except (RuntimeError, OSError, KeyError, ValueError):
            report["cleanup"] = {"status": "FAILED"}
            print(f"Cleanup incomplete. Local recovery directory: {workspace}", file=sys.stderr)
            raise
        finally:
            raw = output.with_suffix(".observations.json")
            write_json(raw, observations)
            report["report_sha256"] = digest(raw.read_bytes())
            write_json(output, [report])


if __name__ == "__main__":
    request_path, scenario_id, output_path = sys.argv[1:]
    execute(Runner(environment(Path(os.devnull), {})), read_json(Path(request_path)),
            scenario_id, Path(output_path).resolve())
