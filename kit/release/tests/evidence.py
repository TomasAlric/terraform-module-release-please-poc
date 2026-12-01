"""Exercise the same gate and evidence verifier on explicit Actions observations."""
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
from unittest.mock import patch
import sys
import zipfile

kit = Path(os.environ.get("KIT_ROOT", Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(kit / "release"))
import verify

spec = importlib.util.spec_from_file_location("gate", kit / "certification" / "aggregate-gate.py")
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)
digest = "1" * 64
workflow = {"id": 52, "run_id": 97, "attempt": 3}
candidate = {"ref": "2.1.1-rc.pr6.abc", "tree": "a" * 40, "commit": "b" * 40}
stable = {"tag": "2.1.0", "commit": "c" * 40}
request = {
    "workflow": workflow, "candidate": candidate, "stable": stable, "release_pr": True,
    "evidence_reuse": {"reused": False}, "metadata_digest": "d" * 64,
    "matrix": [{"id": "upgrade", "job": "Cluster", "required": list(gate.CHECKS),
                "parameters": {"provisions": True}}],
    "allow_retention": False,
}
report = {
    "id": "upgrade", "candidate": candidate, "producer": {**workflow, "job": "Cluster"},
    "parameters": {"provisions": True},
    "checks": dict.fromkeys(gate.CHECKS, "PASS"),
    "downloaded": {"stable": stable, "candidate": candidate},
    "plan": {"sha256": digest, "before_apply": True, "counts": dict.fromkeys(gate.COUNT_KEYS, 0)},
    "state_lineage": {"before": digest, "after": digest},
    "critical_resources": [{"address": "module.cluster.resource", "before": digest, "after": digest}],
    "cleanup": {"status": "DESTROYED", "remaining": 0, "inventory_sha256": digest},
    "report_sha256": digest,
}
results = {"prepare": "success", "jobs": {"Cluster": {"result": "success", "reports": [report]}}}
artifact_name = "checks-97-3"
passed = gate.evaluate(request, results, artifact_name)
assert passed["result"] == "PASS"

for kind in ("combined failure", "missing evidence", "wrong attempt", "unknown cleanup", "cleanup failure",
             "retained release", "destructive plan", "different downloaded tree", "changed state", "not run"):
    mutated = copy.deepcopy(results)
    r = mutated["jobs"]["Cluster"]["reports"][0]
    if kind == "combined failure":
        assert gate.evaluate({**request, "release_pr": False}, results, artifact_name)["result"] == "PASS"
        assert gate.evaluate({**request, "release_pr": False}, results, artifact_name)["result"] == "PASS"
        r["checks"]["runtime"] = "FAIL"
    elif kind == "missing evidence":
        mutated["jobs"]["Cluster"]["reports"] = []
    elif kind == "wrong attempt":
        r["producer"]["attempt"] = 2
    elif kind == "unknown cleanup":
        r["cleanup"]["status"] = "UNKNOWN"
    elif kind == "cleanup failure":
        r["cleanup"]["status"] = "FAILED"
    elif kind == "retained release":
        r["cleanup"]["status"] = "RETAINED"
    elif kind == "destructive plan":
        r["plan"]["counts"]["replace"] = 1
    elif kind == "different downloaded tree":
        r["downloaded"]["candidate"] = {**candidate, "tree": "f" * 40}
    elif kind == "changed state":
        r["state_lineage"]["after"] = "f" * 64
    elif kind == "not run":
        r["checks"]["runtime"] = "NOT_RUN"
    assert gate.evaluate(request, mutated, artifact_name)["result"] == "FAIL", kind
    print("PASS gate refused", kind)

retained_request = copy.deepcopy(request)
retained_request.update(release_pr=False, allow_retention=True)
retained_request["matrix"][0]["parameters"].update(keep_cluster=True, retention_authorization="reviewed-window")
retained = copy.deepcopy(results)
retained["jobs"]["Cluster"]["reports"][0].update(
    parameters=retained_request["matrix"][0]["parameters"],
    cleanup={"status": "RETAINED", "inventory_sha256": digest, "authorization": "reviewed-window", "janitor_reference": "cleanup-46"},
)
assert gate.evaluate(retained_request, retained, artifact_name)["result"] == "PASS"

repository = {"id": 10, "full_name": "example-org/modules-ecs-cluster"}
config = {"github": {"repository": repository["full_name"]},
          "ci": {"workflow_id": 52, "path": ".github/workflows/ci.yml", "check": "Gate", "prepare_job": "Prepare",
                 "artifact_prefix": "checks", "integration_id": 63},
          "certification": {"matrix": [{"job": "Cluster"}]}}
pr = {"head": {"sha": "b" * 40, "ref": "release-branch"}, "merged_at": "2026-10-01T00:15:00Z"}
run = {"id": 97, "run_attempt": 3, "event": "pull_request", "workflow_id": 52,
       "path": config["ci"]["path"], "head_sha": pr["head"]["sha"], "head_branch": pr["head"]["ref"],
       "repository": repository, "head_repository": repository, "conclusion": "success", "status": "completed",
       "html_url": "https://example.invalid/run"}
jobs = [{"id": index, "name": name, "conclusion": "success", "head_sha": pr["head"]["sha"], "run_id": 97,
         "run_attempt": 3, "check_run_url": f"https://example.invalid/check-runs/{index}",
         "completed_at": "2026-10-01T00:00:00Z",
         "steps": [{"name": "Evaluate Infrastructure Certification Gate", "conclusion": "success"}]}
        for index, name in enumerate(("Gate", "Prepare", "Cluster"), 1)]
artifact = {"id": 88, "name": artifact_name, "expired": False,
            "workflow_run": {"id": 97, "head_sha": pr["head"]["sha"], "repository_id": 10, "head_repository_id": 10}}
raw = json.dumps(passed).encode()

class Fake:
    def api(self, endpoint, **_):
        if endpoint.startswith("actions/workflows/"): return {"workflow_runs": [run]}
        if endpoint in ("actions/runs/97", "actions/runs/97/attempts/3"): return run
        if "/jobs?" in endpoint: return [{"jobs": jobs}]
        if endpoint == "check-runs/1": return {"app": {"id": 63}, "name": "Gate", "head_sha": pr["head"]["sha"], "conclusion": "success"}
        if "/artifacts?" in endpoint: return [{"artifacts": [artifact]}]
        if endpoint == "actions/artifacts/88/zip":
            output = io.BytesIO()
            with zipfile.ZipFile(output, "w") as archive:
                archive.writestr("gate-report.json", raw)
            return output.getvalue()
        raise AssertionError(endpoint)
    def job_log(self, job_id):
        assert job_id == 1
        return "2026-10-01T00:00:00.000Z CERTIFICATION_REPORT_SHA256=" + hashlib.sha256(raw).hexdigest() + "\n"

payload = {"installation": config, "pr": pr, "request": request, "selection": [97, 3]}
assert verify.verify(payload, Fake())["artifact"]["id"] == 88

for change, key, replacement in (
    (run, "workflow_id", 99), (run, "head_sha", "e" * 40), (jobs[2], "run_attempt", 2),
    (jobs[2], "completed_at", "2026-10-01T01:00:00Z"), (jobs[2], "name", "Other"),
    (artifact, "expired", True), (artifact["workflow_run"], "head_repository_id", 8),
    (request, "metadata_digest", "f" * 64), (request, "tested", "a" * 40),
):
    old = change.get(key)
    change[key] = replacement
    try:
        verify.verify(payload, Fake())
    except ValueError as denied:
        print("PASS verifier refused", denied)
    else:
        raise AssertionError(key)
    finally:
        if old is None: change.pop(key)
        else: change[key] = old


# Hosted gh can reject raw log control bytes. Captured logs can be read with the
# scoped flag. Other failures still deny the evidence.
blocked = subprocess.CompletedProcess(["gh"], 1, b"", b"pass --allow-escape-sequences to output it anyway")
allowed = subprocess.CompletedProcess(["gh"], 0, b"\x1b[36mRun\x1b[0m", b"")
with patch.object(verify.subprocess, "run", side_effect=[blocked, allowed]) as cli:
    assert verify.github_bytes(["gh", "api", "jobs/1/logs"], {}, job_log=True) == allowed.stdout
    assert cli.call_args.args[0][-1] == "--allow-escape-sequences"
with patch.object(verify.subprocess, "run", return_value=blocked) as cli:
    try:
        verify.github_bytes(["gh", "api", "artifacts/87/zip"], {})
    except subprocess.CalledProcessError:
        assert cli.call_count == 1
    else:
        raise AssertionError("Non-log command was improperly accepted.")
print("PASS: raw log compatibility with scoped subprocess capture")
