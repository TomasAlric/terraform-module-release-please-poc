"""Read GitHub Actions evidence and bind it to the authorized PR and release tree."""
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import zipfile
from datetime import datetime


def require(condition, message):
    if not condition:
        raise ValueError(message)


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def github_bytes(args, env, *, job_log=False):
    result = subprocess.run(args, env=env, capture_output=True)
    if job_log and result.returncode and b"pass --allow-escape-sequences" in result.stderr:
        # Keep the raw bytes in the verifier. Only the expected ASCII marker
        # is inspected and the log is never forwarded to the terminal.
        result = subprocess.run([*args, "--allow-escape-sequences"], env=env, capture_output=True)
    result.check_returncode()
    return result.stdout


class GitHub:
    def __init__(self, installation):
        self.repository = installation["github"]["repository"]
        self.host = installation["github"]["server"].split("://", 1)[1]
        self.env = {**os.environ, "GH_HOST": self.host, "GH_ENTERPRISE_TOKEN": os.environ.get("GH_TOKEN", "")}

    def api(self, path, *, binary=False, paginate=False, job_log=False):
        args = ["gh", "api", "--hostname", self.host]
        if paginate:
            args += ["--paginate", "--slurp"]
        data = github_bytes([*args, f"repos/{self.repository}/{path}"], self.env, job_log=job_log)
        return data if binary else json.loads(data)

    def job_log(self, job_id):
        return self.api(f"actions/jobs/{job_id}/logs", binary=True, job_log=True).decode()


def validated_run(api, config, pr, selection=None):
    rep = config["github"]["repository"]
    ci = config["ci"]
    head = pr["head"]["sha"]
    if selection:
        run_id, attempt = selection
        current = api.api(f"actions/runs/{run_id}")
        require(current["run_attempt"] >= attempt, "Requested attempt does not exist.")
        run = api.api(f"actions/runs/{run_id}/attempts/{attempt}")
    else:
        result = api.api(f"actions/workflows/{ci['workflow_id']}/runs?head_sha={head}&event=pull_request&per_page=1")
        require(result["workflow_runs"], "Candidate CI has no run.")
        run = result["workflow_runs"][0]
    require(run["workflow_id"] == ci["workflow_id"] and run["path"].split("@", 1)[0] == ci["path"] and
            run["event"] == "pull_request" and run["head_sha"] == head and run["head_branch"] == pr["head"]["ref"] and
            run["repository"]["full_name"] == rep and run["head_repository"]["full_name"] == rep,
            "Workflow identity differs from the candidate.")
    if selection:
        require((run["id"], run["run_attempt"]) == tuple(selection), "Run or attempt differs.")
    return run


def validated_jobs(api, config, run, pr):
    run_id, attempt = run["id"], run["run_attempt"]
    pages = api.api(f"actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100", paginate=True)
    jobs = [item for page in pages for item in page["jobs"]]
    required = {config["ci"]["check"], config["ci"]["prepare_job"], *(x["job"] for x in config["certification"]["matrix"])}
    matches = {}
    for name in required:
        found = [job for job in jobs if job["name"] == name]
        require(len(found) == 1, f"Missing or ambiguous required job {name}.")
        job = found[0]
        require(job["conclusion"] == "success" and job["head_sha"] == run["head_sha"] and job["run_id"] == run_id and
                job.get("run_attempt", attempt) == attempt, f"Required job {name} did not succeed in the selected attempt.")
        if pr.get("merged_at"):
            require(timestamp(job["completed_at"]) <= timestamp(pr["merged_at"]), f"Required job {name} completed after merge.")
        matches[name] = job
    gate = matches[config["ci"]["check"]]
    run_path = gate["check_run_url"].split("/check-runs/", 1)[-1]
    require(run_path.isdecimal(), "Missing check-run identity.")
    check = api.api("check-runs/" + run_path)
    require(check["app"]["id"] == config["ci"]["integration_id"] and check["name"] == config["ci"]["check"] and
            check["head_sha"] == run["head_sha"] and check["conclusion"] == "success", "Unexpected Actions check identity.")
    return matches


def read_report(api, config, run, gate):
    run_id, attempt = run["id"], run["run_attempt"]
    artifact_name = f"{config['ci']['artifact_prefix']}-{run_id}-{attempt}"
    pages = api.api(f"actions/runs/{run_id}/artifacts?name={artifact_name}&per_page=100", paginate=True)
    artifacts = [a for page in pages for a in page["artifacts"] if a["name"] == artifact_name]
    require(len(artifacts) == 1 and not artifacts[0]["expired"], "Missing, expired or ambiguous certification artifact.")
    artifact = artifacts[0]
    arun = artifact.get("workflow_run") or {}
    require(arun["id"] == run_id and arun["head_sha"] == run["head_sha"] and
            arun["repository_id"] == run["repository"]["id"] and
            arun["head_repository_id"] == run["head_repository"]["id"], "Artifact workflow origin differs.")
    log = api.job_log(gate["id"])
    require(any(step["name"] == "Evaluate Infrastructure Certification Gate" and step["conclusion"] == "success"
                for step in gate["steps"]), "Unexpected gate step identity.")
    marker = re.findall(r"^[0-9T:Z.-]+ CERTIFICATION_REPORT_SHA256=([a-f0-9]{64})\s*$", log, re.MULTILINE)
    require(len(marker) == 1, "Missing or ambiguous report digest in the trusted gate step.")
    archive = api.api(f"actions/artifacts/{artifact['id']}/zip", binary=True)
    with zipfile.ZipFile(io.BytesIO(archive)) as zipped:
        files = zipped.infolist()
        require(len(files) == 1 and files[0].filename == "gate-report.json" and
                0 < files[0].file_size <= 1024 * 1024, "Unexpected certification archive contents.")
        raw = zipped.read(files[0])
    digest = hashlib.sha256(raw).hexdigest()
    require(digest == marker[0], "Certification bytes differ from the gate digest.")
    report = json.loads(raw)
    require(report.get("schema") == 1 and report.get("result") == "PASS" and report.get("artifact") == artifact_name and
            report.get("failures") == [], "Certification gate did not PASS.")
    return report, {"id": artifact["id"], "name": artifact_name, "report_sha256": digest}


def observations(payload, api):
    config, pr = payload["installation"], payload["pr"]
    run = validated_run(api, config, pr, payload.get("selection"))
    require(run["status"] == "completed" and run["conclusion"] == "success", "The selected certification run did not succeed.")
    jobs = validated_jobs(api, config, run, pr)
    gate = jobs[config["ci"]["check"]]
    report, artifact = read_report(api, config, run, gate)
    actual = report["request"]
    require(actual["workflow"] == {"id": run["workflow_id"], "run_id": run["id"], "attempt": run["run_attempt"]} and
            actual["evidence_reuse"]["reused"] is False, "Attempt mismatch or reused evidence.")
    return actual, {
        "run_id": run["id"], "attempt": run["run_attempt"], "url": run["html_url"],
        "job_id": gate["id"], "certified_at": gate["completed_at"],
        "job_ids": {name: job["id"] for name, job in sorted(jobs.items())},
        "artifact": artifact, "scenarios": report["scenarios"], "upgrade_impact": report["upgrade_impact"],
    }


def verify(payload, api):
    actual, evidence = observations(payload, api)
    expected = {**payload["request"], "workflow": actual["workflow"]}
    require(actual == expected, "Metadata, baseline, tree, policy or suite differs.")
    return evidence


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        print(json.dumps(verify(payload, GitHub(payload["installation"])), ensure_ascii=False))
    except (ValueError, KeyError, TypeError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        sys.exit(f"Certification denied: {error}")
