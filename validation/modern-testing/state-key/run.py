#!/usr/bin/env python3
"""Run the synthetic Terraform Test upgrade and verify its evidence."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET


SOURCE = "https://github.com/TomasAlric/abc-modules-ecs-cluster.git"
STABLE = "afb280745bc423bc07b5032e0f936b983d430fe3"
CANDIDATE = "7e2c444168a12fe3a18e28c1f24d67f2723828af"
TREES = {
    STABLE: "ec96ef65b0d5f41c5ba9ee1ab1dd69c8f4ad41a3",
    CANDIDATE: "57df42f6b4857e960d8caaa03bf828e85af39dca",
}
ADDRESSES = {
    "terraform_data.data_integrity_marker",
    "module.cluster.terraform_data.capacity_provider",
    "module.cluster.terraform_data.cluster_metadata",
    "module.cluster.terraform_data.ecs_cluster",
    "module.cluster.terraform_data.node_group",
}
UPDATES = {
    "module.cluster.terraform_data.cluster_metadata",
    "module.cluster.terraform_data.ecs_cluster",
}
PROBE = "terraform_data.partial_apply_probe[0]"
VERSION = "1.17.3"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def execute(command, directory, environment, artifact=None, expected=0):
    result = subprocess.run(
        command, cwd=directory, env=environment, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True, check=False,
    )
    if artifact:
        artifact.write_text(result.stdout)
        if result.stderr:
            artifact.with_suffix(artifact.suffix + ".stderr").write_text(result.stderr)
    require(
        result.returncode == expected,
        f"{command[1:]} exited {result.returncode}, expected {expected}\n"
        f"{result.stderr or result.stdout[-1600:]}",
    )
    return result.stdout


def checkout_files(directory):
    # Exclude Git metadata. Terraform's downloaded copies can omit it.
    files = {}
    for item in directory.rglob("*"):
        relative = item.relative_to(directory)
        if relative.parts[0] == ".git":
            continue
        if item.is_symlink():
            mode = "120000"
            content = os.fsencode(os.readlink(item))
        elif item.is_file():
            mode = "100755" if item.stat().st_mode & 0o100 else "100644"
            content = item.read_bytes()
        else:
            continue
        blob = hashlib.sha1(f"blob {len(content)}\0".encode() + content).hexdigest()
        files[relative.as_posix()] = (mode, blob)
    return files


def verify_modules(fixture, environment):
    manifest = json.loads((fixture / ".terraform/modules/modules.json").read_text())
    modules = [m for m in manifest["Modules"] if m["Source"].startswith("git::")]
    trees = {}
    for module in modules:
        directory = fixture / module["Dir"]
        if not (directory / ".git").exists():
            continue
        git = ["git", "-C", str(directory)]
        root = execute(git + ["rev-parse", "--show-toplevel"], fixture, environment).strip()
        require(Path(root).resolve() == directory.resolve(), f"Git root mismatch: {directory}")
        commit, tree = execute(git + ["show", "-s", "--format=%H %T"], fixture, environment).split()
        require(TREES.get(commit) == tree, f"Unexpected module checkout: {commit} {tree}")
        tree_files = {}
        for row in execute(git + ["ls-tree", "-r", "-z", "HEAD"], fixture, environment).split("\0"):
            if row:
                record, filename = row.split("\t", 1)
                mode, kind, blob = record.split()
                require(kind == "blob", f"Unexpected Git entry type: {kind}")
                tree_files[filename] = (mode, blob)
        trees[commit] = tree_files

    require(trees.keys() == TREES.keys(), "Both pinned Git objects must be downloaded.")
    verified = []
    for module in modules:
        directory = fixture / module["Dir"]
        commit = STABLE if module["Key"] == "cluster" else CANDIDATE
        require(module["Source"] == f"git::{SOURCE}?ref={commit}", f"Incorrect source: {module}")
        git_checkout = (directory / ".git").exists()
        # Terraform omits dotfiles when copying an already downloaded Git module.
        omitted = [] if git_checkout else [
            name for name in trees[commit] if any(part.startswith(".") for part in Path(name).parts)
        ]
        expected_files = {name: entry for name, entry in trees[commit].items() if name not in omitted}
        require(checkout_files(directory) == expected_files, f"Installed files differ from Git tree: {directory}")
        verified.append({
            "module": module["Key"],
            "source": module["Source"],
            "commit": commit,
            "tree": TREES[commit],
            "git_checkout": git_checkout,
            "omitted_dotfiles": sorted(omitted),
        })
    return verified


def verify_run(terraform, fixture, artifacts, environment, case, expected, diagnostic=None):
    trace = artifacts / f"{case}.trace"
    junit = artifacts / f"{case}.xml"
    raw = execute(
        [terraform, "test", "-json", "-verbose", f"-filter=tests/{case}.tftest.hcl", f"-junit-xml={junit}"],
        fixture, dict(environment, TF_LOG="TRACE", TF_LOG_PATH=str(trace)),
        artifacts / f"{case}.jsonl", expected=1 if diagnostic else 0,
    )
    events = [json.loads(line) for line in raw.splitlines()]
    statuses = {
        event["test_run"]["run"]: event["test_run"]["status"]
        for event in events
        if event["type"] == "test_run" and event["test_run"]["progress"] == "complete"
    }
    errors = [
        (event.get("@testrun"), event["diagnostic"]["summary"], event["diagnostic"]["detail"])
        for event in events
        if event["type"] == "diagnostic" and event["diagnostic"]["severity"] == "error"
    ]
    require(statuses == expected, f"Unexpected Terraform Test status: {case}: {statuses}")
    expected_errors = [diagnostic] if diagnostic else []
    require(
        len(errors) == len(expected_errors) and all(
            run == want_run and summary == want_summary and want_detail in detail
            for (run, summary, detail), (want_run, want_summary, want_detail) in zip(errors, expected_errors)
        ),
        f"Unexpected Terraform diagnostics: {case}: {errors}",
    )
    suite = ET.parse(junit).getroot().find("testsuite")
    xml_statuses = {}
    for testcase in suite.findall("testcase"):
        elements = [child.tag for child in testcase if child.tag in {"failure", "error", "skipped"}]
        require(len(elements) <= 1, f"Ambiguous JUnit status in {case}: {testcase.attrib}")
        xml_statuses[testcase.get("name")] = {"skipped": "skip", "failure": "fail"}.get(
            elements[0], elements[0]
        ) if elements else "pass"
    require(
        xml_statuses == expected and int(suite.get("tests")) == len(expected)
        and int(suite.get("errors")) == list(expected.values()).count("error")
        and int(suite.get("skipped")) == list(expected.values()).count("skip")
        and int(suite.get("failures")) == list(expected.values()).count("fail"),
        f"Unexpected JUnit results: {case}: {xml_statuses}",
    )
    phases = [event["test_file"]["progress"] for event in events if event["type"] == "test_file"]
    require(phases == ["starting", "teardown", "complete"], f"Missing native teardown: {case}: {phases}")
    require(not any(e["type"] in {"test_cleanup", "test_interrupt"} for e in events), f"Incomplete teardown: {case}")
    traces = trace.read_text()
    cleanup_begin = traces.index('vertex "cleanup.upgrade": starting visit')
    cleanup_end = traces.index('vertex "cleanup.upgrade": visit complete', cleanup_begin)
    destroyed = set(re.findall(r'vertex "([^"]+) \(destroy\)": visit complete', traces[cleanup_begin:cleanup_end]))
    resources = {name for name in destroyed if name in ADDRESSES or name == PROBE}
    require(
        resources == (ADDRESSES | {PROBE} if case == "apply-failure" else ADDRESSES),
        f"Unexpected destroy nodes: {case}: {resources}",
    )
    summary = {"runs": statuses, "native_cleanup_addresses": sorted(resources), "diagnostics": errors}
    return events, summary


def resource_ids(module):
    ids = {resource["address"]: resource["values"]["id"] for resource in module.get("resources", [])}
    for child in module.get("child_modules", []):
        ids.update(resource_ids(child))
    return ids


def test_payloads(events, kind):
    return {event["@testrun"]: event[kind] for event in events if event["type"] == kind}


def verify_upgrade(events):
    plans = test_payloads(events, "test_plan")
    states = test_payloads(events, "test_state")
    baseline = resource_ids(states["apply_stable"]["root_module"])
    candidate = resource_ids(states["apply_candidate"]["root_module"])
    require(baseline.keys() == ADDRESSES and baseline == candidate and all(baseline.values()), "Resource identity changed.")
    marker = states["apply_stable"]["outputs"]["integrity_marker"]["value"]
    require(marker == states["apply_candidate"]["outputs"]["integrity_marker"]["value"], "Consumer marker changed.")
    actions = {
        name: {r["address"]: r["change"]["actions"] for r in plan["resource_changes"]}
        for name, plan in plans.items()
    }
    require(actions == {
        "plan_candidate": {address: ["update" if address in UPDATES else "no-op"] for address in ADDRESSES},
        "plan_idempotency": {address: ["no-op"] for address in ADDRESSES},
        "plan_empty_state": {address: ["create"] for address in ADDRESSES},
    }, f"Unexpected plan operations: {actions}")
    return {"baseline_resource_ids": baseline, "candidate_resource_ids": candidate, "plan_actions": actions}


def verify_persistence_limits(terraform, work, artifacts, environment):
    probe = work / "experimental-syntax"
    probe.mkdir()
    (probe / "main.tf").write_text('resource "terraform_data" "probe" {}\n')
    candidates = {
        "run_backend": (
            'run "probe" {\n  command = apply\n  state_key = "probe"\n  backend "local" {}\n}\n',
            "The backend block is only available within run blocks in experimental builds",
        ),
        "skip_cleanup": (
            'test {\n  skip_cleanup = true\n}\nrun "probe" {\n  command = apply\n}\n',
            "The skip_cleanup attribute is only available in experimental builds",
        ),
    }
    for feature, (syntax, expected_error) in candidates.items():
        (probe / "limits.tftest.hcl").write_text(syntax)
        log = artifacts / f"{feature}-limit.log"
        execute([terraform, "init", "-backend=false", "-no-color", "-input=false"], probe, environment, log, expected=1)
        errors = log.with_suffix(".log.stderr").read_text()
        require(expected_error in " ".join(errors.split()), f"Unexpected diagnostic for {feature}: {errors}")
    return dict.fromkeys(candidates, "experimental_only")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifacts", type=Path, help="New directory for experiment evidence")
    args = parser.parse_args()
    artifacts = args.artifacts.resolve()
    artifacts.mkdir(parents=True)
    terraform = shutil.which(os.environ.get("TERRAFORM_BIN", "terraform"))
    require(terraform, "Terraform executable not found.")
    environment = {
        "PATH": os.environ["PATH"],
        "CHECKPOINT_DISABLE": "1",
        "TF_CLI_CONFIG_FILE": os.devnull,
        "TF_IN_AUTOMATION": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_TERMINAL_PROMPT": "0",
    }
    local = os.environ.get("ECS_LOCAL_REPO")
    if local:
        environment.update({
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": f"url.{Path(local).resolve().as_uri()}.insteadOf",
            "GIT_CONFIG_VALUE_0": SOURCE,
        })

    with tempfile.TemporaryDirectory(prefix="terraform-test-state-key-") as tmp:
        work = Path(tmp)
        fixture = work / "fixture"
        source = Path(__file__).resolve().parent
        fixture.mkdir()
        shutil.copyfile(source / "main.tf", fixture / "main.tf")
        shutil.copytree(source / "candidate", fixture / "candidate", ignore=shutil.ignore_patterns(".terraform"))
        shutil.copytree(source / "tests", fixture / "tests")
        version = json.loads(execute([terraform, "version", "-json"], work, environment, artifacts / "version.json"))
        require(version["terraform_version"] == VERSION, f"Expected Terraform {VERSION}.")
        execute([terraform, "init", "-backend=false", "-no-color", "-input=false"], fixture, environment, artifacts / "init.log")
        modules = verify_modules(fixture, environment)
        providers = execute([terraform, "providers", "-no-color"], fixture, environment, artifacts / "providers.log")
        require(set(re.findall(r"provider\[([^]]+)\]", providers)) == {"terraform.io/builtin/terraform"}, "Unexpected provider.")

        cases = {
            "upgrade": (dict.fromkeys(("apply_stable", "plan_candidate", "apply_candidate", "plan_idempotency", "plan_empty_state"), "pass"), None),
            "plan-failure": (
                {"apply_stable": "pass", "reject_candidate_plan": "error", "skip_candidate_apply": "skip"},
                ("reject_candidate_plan", "Invalid value for variable", "Injected candidate planning failure."),
            ),
            "apply-failure": (
                {"apply_stable": "pass", "fail_during_candidate_apply": "error", "skip_idempotency": "skip"},
                ("fail_during_candidate_apply", "Resource postcondition failed", "Injected candidate failure after the probe received an ID."),
            ),
            "replanning": (dict.fromkeys(("apply_stable", "plan_candidate", "apply_with_changed_input"), "pass"), None),
        }
        results = {}
        for case, (statuses, diagnostic) in cases.items():
            events, result = verify_run(terraform, fixture, artifacts, environment, case, statuses, diagnostic)
            if case == "upgrade":
                result.update(verify_upgrade(events))
            if case == "replanning":
                planned = test_payloads(events, "test_plan")["plan_candidate"]["output_changes"]["phase"]["after"]
                applied = test_payloads(events, "test_state")["apply_with_changed_input"]["outputs"]["phase"]["value"]
                require((planned, applied) == ("candidate", "different-from-plan"), "Replanning counterexample did not run.")
                result.update({"inspected_plan_phase": planned, "applied_phase": applied, "plan_apply_binding": False})
            results[case] = result

        state_artifacts = list(fixture.rglob("*.tfstate*")) + list(fixture.rglob("*.tfplan"))
        require(not state_artifacts, f"Unexpected persistent state or plan file: {state_artifacts}")
        limits = verify_persistence_limits(terraform, work, artifacts, environment)
        summary = {
            "experiment": "terraform-test-state-key",
            "operational_certificate": False,
            "terraform": VERSION,
            "module_transport": "local Git mirror" if local else "public HTTPS",
            "installed_modules": modules,
            "cases": results,
            "persistence_limits": limits,
            "persistent_state_or_saved_plan_files": len(state_artifacts),
        }
        (artifacts / "summary.json").write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n")
        print(f"Verified state_key evidence in {artifacts / 'summary.json'}")


if __name__ == "__main__":
    main()
