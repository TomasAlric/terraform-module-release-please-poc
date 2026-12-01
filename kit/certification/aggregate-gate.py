#!/usr/bin/env python3
"""Evaluate the complete, attempt-bound adapter report. Inputs are JSON from required jobs."""
import hashlib
import json
import re
import sys
from pathlib import Path

CHECKS = (
    "contracts", "fresh_installation", "upgrade", "plan_policy",
    "critical_preservation", "idempotency", "runtime",
)
STATES = {"PASS", "FAIL", "NOT_RUN", "NOT_APPLICABLE"}
CLEANUP = {"DESTROYED", "FAILED", "UNKNOWN", "RETAINED", "NOT_APPLICABLE"}
COUNT_KEYS = ("create", "update", "replace", "delete")
HEX = re.compile(r"[a-f0-9]{64}")


def digest(value):
    return hashlib.sha256(value).hexdigest()


def is_digest(value):
    return isinstance(value, str) and HEX.fullmatch(value)


def evaluate(request, results, artifact_name):
    errors, scenarios = [], []
    totals = dict.fromkeys(COUNT_KEYS, 0)
    if not request or results.get("prepare") != "success":
        errors.append("Candidate preparation did not succeed.")
    incoming = results.get("jobs", {}) or {}
    for case in (request or {}).get("matrix", []):
        key, job = case["id"], case["job"]
        source = incoming.get(job) or {}
        group = source.get("reports") or []
        reports = [r for r in group if isinstance(r, dict) and r.get("id") == key]
        if source.get("result") != "success":
            errors.append(f"{job} did not succeed.")
        if len(reports) != 1:
            errors.append(f"{key}: mandatory result missing or duplicated.")
            scenarios.append({"id": key, "checks": dict.fromkeys(case["required"], "NOT_RUN"), "cleanup": {"status": "UNKNOWN"}})
            continue
        report = reports[0]
        scenarios.append(report)
        expected = {**request["workflow"], "job": job}
        if report.get("producer") != expected:
            errors.append(f"{key}: evidence origin differs from the run or attempt.")
        if report.get("candidate") != request["candidate"] or report.get("parameters") != case["parameters"]:
            errors.append(f"{key}: tested input differs from the immutable candidate or matrix.")
        status = report.get("checks") or {}
        if set(status) != set(CHECKS) or any(s not in STATES for s in status.values()):
            errors.append(f"{key}: invalid validation results.")
        for check in case["required"]:
            if status.get(check) != "PASS":
                errors.append(f"{key}: {check} is {status.get(check, 'NOT_RUN')}.")
        if any(result == "FAIL" for result in status.values()):
            errors.append(f"{key}: a validation failed.")
        if "fresh_installation" in case["required"] or "upgrade" in case["required"]:
            fetched = report.get("downloaded", {})
            if fetched.get("candidate") != request["candidate"]:
                errors.append(f"{key}: remote candidate content was not verified.")
            if "upgrade" in case["required"] and fetched.get("stable") != request["stable"]:
                errors.append(f"{key}: remote stable content was not verified.")
        if "upgrade" in case["required"]:
            lineage = report.get("state_lineage", {})
            if not is_digest(lineage.get("before")) or lineage.get("before") != lineage.get("after"):
                errors.append(f"{key}: state lineage changed or was not verified.")
        if "critical_preservation" in case["required"]:
            resources = report.get("critical_resources", [])
            if not isinstance(resources, list) or not resources or any(
                not isinstance(item, dict) or not item.get("address") or not is_digest(item.get("before")) or
                item.get("before") != item.get("after") for item in resources
            ):
                errors.append(f"{key}: critical resource identities changed or were not verified.")
        if "plan_policy" in case["required"]:
            impact = report.get("plan", {}).get("counts", {})
            if set(impact) != set(COUNT_KEYS) or any(type(n) is not int or n < 0 for n in impact.values()):
                errors.append(f"{key}: plan action counts missing or invalid.")
            else:
                for action, count in impact.items():
                    totals[action] += count
                if impact["replace"] or impact["delete"]:
                    errors.append(f"{key}: destructive upgrade plan blocked.")
            if not is_digest(report.get("plan", {}).get("sha256")) or report.get("plan", {}).get("before_apply") is not True:
                errors.append(f"{key}: plan lacks evidence of review before apply.")
        cleanup = report.get("cleanup") or {}
        cleanup_status = cleanup.get("status")
        if cleanup_status not in CLEANUP:
            errors.append(f"{key}: invalid cleanup status.")
        elif cleanup_status == "DESTROYED":
            if cleanup.get("remaining") != 0 or not is_digest(cleanup.get("inventory_sha256")):
                errors.append(f"{key}: no verified empty inventory after destroy.")
        elif cleanup_status == "RETAINED":
            if not request["allow_retention"] or request["release_pr"] or case["parameters"].get("keep_cluster") is not True or not (
                is_digest(cleanup.get("inventory_sha256")) and cleanup.get("janitor_reference") and cleanup.get("authorization") and
                cleanup["authorization"] == case["parameters"].get("retention_authorization")
            ):
                errors.append(f"{key}: retention is not authorized for this certification.")
        elif cleanup_status != "NOT_APPLICABLE" or case["parameters"].get("provisions") is not False:
            errors.append(f"{key}: cleanup is {cleanup_status}.")
        if not is_digest(report.get("report_sha256")):
            errors.append(f"{key}: execution report digest is required.")
    return {
        "schema": 1,
        "result": "FAIL" if errors else "PASS",
        "request": request,
        "scenarios": scenarios,
        "upgrade_impact": totals,
        "failures": errors,
        "artifact": artifact_name,
    }


def main():
    source, output, artifact_name = sys.argv[1:]
    payload = json.loads(Path(source).read_text())
    report = evaluate(payload["request"], payload["results"], artifact_name)
    data = (json.dumps(report, indent=2, ensure_ascii=False) + "\n").encode()
    Path(output).write_bytes(data)
    if report["result"] != "PASS":
        for message in report["failures"]:
            print(message)
        return 1
    print(f"CERTIFICATION_REPORT_SHA256={digest(data)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
