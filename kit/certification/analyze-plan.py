#!/usr/bin/env python3
"""Classify upgrade plan actions and refuse destructive infrastructure changes."""
import argparse
import json
import sys

def classify_actions(actions):
    if actions == ["no-op"] or actions == ["read"]:
        return "no_op"
    if actions == ["create"]:
        return "create"
    if actions == ["update"]:
        return "update"
    if actions == ["delete"]:
        return "delete"
    if set(actions) == {"create", "delete"} and len(actions) == 2:
        return "replace"
    return "unknown"


def analyze_plan(plan, critical_addresses):
    if not isinstance(plan.get("resource_changes"), list) or plan.get("errored"):
        raise ValueError("Expected a complete Terraform plan containing resource_changes")
    counts = {
        "create": 0,
        "update": 0,
        "replace": 0,
        "delete": 0,
        "no_op": 0,
    }
    resource_details = []
    violations = []
    critical_preservation = "PASS"
    contract_compatibility = "PASS"

    for rc in plan.get("resource_changes", []):
        address = rc.get("address", "")
        change = rc.get("change", {})
        actions = change.get("actions", [])
        action_class = classify_actions(actions)
        if action_class in counts:
            counts[action_class] += 1
        else:
            violations.append(f"UNKNOWN_PLAN_ACTION: Resource '{address}' has unrecognized actions {actions}")

        critical = address in critical_addresses
        replace_paths = change.get("replace_paths", [])

        resource_details.append({
            "address": address,
            "action": action_class,
            "critical": critical,
            "replace_paths": replace_paths,
        })

        if critical and action_class == "replace":
            critical_preservation = "FAIL"
            violations.append(
                f"CRITICAL_REPLACE_BLOCKED: Critical resource '{address}' scheduled for replacement "
                f"(actions={actions}, replace_paths={replace_paths}). "
                f"Replacement of critical stateful infrastructure is blocked before apply."
            )
        elif critical and action_class == "delete":
            critical_preservation = "FAIL"
            violations.append(
                f"CRITICAL_DELETE_BLOCKED: Critical resource '{address}' scheduled for deletion."
            )
        elif not critical and action_class in {"replace", "delete"}:
            critical_preservation = "FAIL"
            violations.append(
                f"UNAUTHORIZED_DESTRUCTIVE_CHANGE: Resource '{address}' scheduled for '{action_class}' without migration authorization."
            )

    return {
        "counts": {action: counts[action] for action in ("create", "update", "replace", "delete")},
        "critical_resource_preservation": critical_preservation,
        "upgrade_authorization": "PASS" if not violations else "FAIL",
        "resources": resource_details,
        "violations": violations,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--plan-json", required=True)
    parser.add_argument("--critical-address", action="append", default=[])
    parser.add_argument("--output-json", required=True)
    args = parser.parse_args()
    with open(args.plan_json, encoding="utf-8") as source:
        result = analyze_plan(json.load(source), set(args.critical_address))
    with open(args.output_json, "w", encoding="utf-8") as output:
        json.dump(result, output, indent=2)
        output.write("\n")
    return 0 if result["upgrade_authorization"] == "PASS" else 2


if __name__ == "__main__":
    sys.exit(main())
