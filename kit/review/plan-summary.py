#!/usr/bin/env python3
"""Summarize a saved plan's resource and output actions for review."""

import argparse
import json
from pathlib import Path
import re
import runpy
import sys


classify_actions = runpy.run_path(str(
    Path(__file__).resolve().parents[1] / "certification" / "analyze-plan.py"
))["classify_actions"]
NAME = re.compile(r"[a-zA-Z_][a-zA-Z0-9_]{0,95}")
FORMAT = re.compile(r"1\.[0-9]+")
MAX_BYTES = 16 * 1024 * 1024
OPERATIONS = ("create", "update", "replace", "delete")


def has_unknown(value):
    if isinstance(value, dict):
        return any(map(has_unknown, value.values()))
    if isinstance(value, list):
        return any(map(has_unknown, value))
    return value is not False and value is not None


def action(change):
    if not isinstance(change, dict):
        raise ValueError("Expected a change")
    actions = change.get("actions")
    if not isinstance(actions, list) or not all(isinstance(item, str) for item in actions):
        raise ValueError("Unexpected actions")
    return classify_actions(actions)


def changed_attributes(before, after):
    if not isinstance(before, dict) or not isinstance(after, dict):
        raise ValueError("Missing comparable resource values")
    fields = before.keys() | after.keys()
    if any(not NAME.fullmatch(field) for field in fields):
        raise ValueError("Unsupported resource attribute")
    return sorted(
        field for field in fields if field not in before or field not in after
        or json.dumps(before[field], sort_keys=True) != json.dumps(after[field], sort_keys=True)
    )


def describe(plan):
    if (
        not isinstance(plan, dict)
        or not FORMAT.fullmatch(str(plan.get("format_version")))
        or plan.get("complete") is not True
        or plan.get("errored") is not False
        or type(plan.get("applyable")) is not bool
        or any(plan.get(key) for key in ("resource_drift", "deferred_changes", "action_invocations"))
    ):
        raise ValueError("Not a complete supported plan")
    if any(check.get("status") != "pass" for check in plan.get("checks", [])):
        raise ValueError("Unresolved checks")
    rows, outputs = plan.get("resource_changes", []), plan.get("output_changes", {})
    if not isinstance(rows, list) or not isinstance(outputs, dict):
        raise ValueError("Malformed plan")
    operations = dict.fromkeys(OPERATIONS, 0)
    output_operations = dict.fromkeys(("create", "update", "delete"), 0)
    seen, reasons, resources = set(), set(), []
    for row in rows:
        address, resource_type, change = row["address"], row["type"], row["change"]
        if (
            not isinstance(address, str) or not address or address in seen or not NAME.fullmatch(resource_type)
            or row.get("previous_address") or row.get("deposed") or change.get("importing") is not None
            or change.get("generated_config")
        ):
            raise ValueError("Unsupported resource identity")
        seen.add(address)
        operation = action(change)
        mode = row["mode"]
        if (mode not in {"managed", "data"} or operation == "unknown"
                or (mode == "managed" and change["actions"] == ["read"])):
            raise ValueError("Unsupported resource action")
        if operation == "no_op":
            if change["actions"] == ["no-op"] and changed_attributes(change.get("before"), change.get("after")):
                raise ValueError("Inconsistent no-op")
            if has_unknown(change.get("after_unknown")):
                reasons.add("unknown_values")
            continue
        if mode != "managed":
            raise ValueError("Unsupported data source action")
        operations[operation] += 1
        attributes = changed_attributes(change.get("before"), change.get("after")) if operation == "update" else []
        if has_unknown(change.get("after_unknown")):
            reasons.add("unknown_values")
        resources.append({"type": resource_type, "action": operation, "attributes": attributes})
    for change in outputs.values():
        operation = action(change)
        if operation != "no_op" and operation not in output_operations:
            raise ValueError("Unsupported output action")
        if operation != "no_op":
            output_operations[operation] += 1
        elif change["actions"] != ["no-op"] or (
            json.dumps(change.get("before"), sort_keys=True) != json.dumps(change.get("after"), sort_keys=True)
        ):
            raise ValueError("Inconsistent output no-op")
        if has_unknown(change.get("after_unknown")):
            reasons.add("unknown_values")

    if sum(operations.values()):
        kind = "resource_changes"
    elif sum(output_operations.values()):
        kind = "output_only"
    else:
        kind = "no_op"
    if plan["applyable"] != (kind != "no_op"):
        raise ValueError("Unexpected applyability")
    if operations["replace"] or operations["delete"]:
        reasons.add("destructive_actions")
    # Retain types and attribute names only. Addresses can contain arbitrary instance keys.
    resources.sort(key=lambda row: (row["type"], row["action"], row["attributes"]))
    return {
        "schema": 1, "status": "review" if reasons else "observed", "kind": kind,
        "operations": operations, "output_operations": output_operations,
        "resources": resources, "reasons": sorted(reasons),
    }


def summarize(raw):
    try:
        if len(raw) > MAX_BYTES:
            raise ValueError("Plan exceeds the review limit")
        return describe(json.loads(raw))
    except (ValueError, TypeError, AttributeError, KeyError, RecursionError):
        return {
            "schema": 1, "status": "review", "kind": "unknown", "operations": None,
            "output_operations": None, "resources": [], "reasons": ["unsupported_plan"],
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan-json", default="-")
    args = parser.parse_args()
    if args.plan_json == "-":
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
    else:
        with open(args.plan_json, "rb") as source:
            raw = source.read(MAX_BYTES + 1)
    print(json.dumps(summarize(raw)))


if __name__ == "__main__":
    main()
