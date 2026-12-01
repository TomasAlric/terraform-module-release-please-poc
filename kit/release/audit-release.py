#!/usr/bin/env python3
"""Audit a published release using the tag, commit, certificate, API and job provenance."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote

from verify import github_bytes


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def audit(args):
    host = args.host
    env = {**os.environ, "GH_HOST": host}
    root = f"repos/{args.repository}/"

    def api(endpoint, binary=False, asset=False):
        headers = ["-H", "Accept: application/octet-stream"] if asset else []
        data = github_bytes(["gh", "api", "--hostname", host, *headers, root + endpoint], env,
                            job_log=endpoint.startswith("actions/jobs/") and endpoint.endswith("/logs"))
        return data if binary else json.loads(data)

    tag = quote(args.tag, safe="")
    release = api("releases/tags/" + tag)
    commit = api("commits/" + tag)
    require(not release["draft"] and not release["prerelease"] and release["tag_name"] == args.tag,
            "Release is not stable or tag differs.")
    tree = commit["commit"]["tree"]["sha"]
    assets = [asset for asset in release["assets"] if asset["name"] == "certification.json"]
    require(len(assets) <= 1, "Ambiguous certificate.")
    history = json.loads(Path(args.history).read_text())[args.tag] if args.history and not assets else None
    require(assets or history, "No published certificate or reviewed historical inventory.")
    raw = api(f"releases/assets/{assets[0]['id']}", binary=True, asset=True) if assets else None
    proof = json.loads(raw) if raw else history
    require(proof["repository"] == args.repository and proof["merge_commit"] == commit["sha"] and
            proof["certified_tree"] == tree and proof["result"] == "success", "Certificate or historical inventory differs from the release.")
    policy = proof.get("policy_version", 0) if raw else 0
    require(policy in (0, 1, 2, 3, 4), "Unknown certificate policy.")
    publisher = proof.get("publisher_id")
    if publisher is not None:
        require(release["author"]["id"] == publisher, "Unexpected publisher.")
    if history:
        require(release["id"] == history["release_id"] and args.tag == history["tag"] and
                digest((release["body"] or "").encode()) == history["notes_sha256"], "Historical release ID changed.")
    expected_tag = proof.get("tag") or ("v" + proof["version"])
    require(expected_tag == args.tag, "Published tag differs from the recorded version.")
    pr = api(f"pulls/{proof['pull_request']}")
    run = api(f"actions/runs/{proof['run_id']}")
    require(pr["merged"] and pr["merge_commit_sha"] == commit["sha"] and
            (history is None or pr["user"]["id"] == history["pr_author_id"]) and
            run["event"] == "pull_request" and run["head_sha"] == pr["head"]["sha"],
            "Unexpected release PR or run.")
    if proof.get("attempt"):
        run = api(f"actions/runs/{proof['run_id']}/attempts/{proof['attempt']}")
    require(run["conclusion"] == "success" and run["head_sha"] == pr["head"]["sha"], "Certification did not succeed.")
    manifest = api("contents/.release-please-manifest.json?ref=" + commit["sha"])
    require(json.loads(base64.b64decode(manifest["content"])) == {args.package: proof["version"]}, "Manifest differs from release.")
    changelog = api("contents/" + quote(args.changelog) + "?ref=" + commit["sha"])
    notes = (release["body"] or "").strip()
    require(notes and (notes in base64.b64decode(changelog["content"]).decode() or history and history.get("manual")),
            "Release notes differ from changelog.")
    proposal_digest = None
    if policy in (2, 3):
        expected = ("result", "fresh_installation", "consumer_upgrade", "terraform_contracts", "upgrade_impact_policy",
                    "post_upgrade_idempotency", "cleanup")
        require(all(proof["certification"].get(key) == "PASS" for key in expected), "Required historical certificates did not PASS.")
    if policy >= 3:
        obj = api("git/ref/tags/" + args.tag)["object"]
        require(obj["type"] == "tag", "Expected an annotated tag.")
        annotation = api("git/tags/" + obj["sha"])
        proposal = {"proof": proof, "name": release["name"], "notes": release["body"]}
        proposal_digest = digest(json.dumps(proposal, separators=(",", ":"), ensure_ascii=False).encode())
        require(annotation["object"]["type"] == "commit" and annotation["object"]["sha"] == commit["sha"] and
                annotation["tag"] == args.tag and annotation["message"].strip() == "proposal-sha256 " + proposal_digest and
                proof["evidence_reuse"]["reused"] is False and proof["candidate_head"] == run["head_sha"],
                "Tag annotation, attempt or evidence differs.")
    if policy == 4:
        require(release["target_commitish"] == commit["sha"] and
                raw == (json.dumps(proof, indent=2, ensure_ascii=False) + "\n").encode(),
                "Certificate bytes or release target differ.")
        job = api(f"actions/jobs/{proof['job_id']}")
        require(job["run_id"] == run["id"] and job["conclusion"] == "success" and job["head_sha"] == run["head_sha"],
                "Gate job differs.")
    if policy < 4:
        # Historical workflows printed the tree but produced neither artifacts nor a v4 gate.
        attempt = proof.get("attempt") or run["run_attempt"]
        jobs = api(f"actions/runs/{run['id']}/attempts/{attempt}/jobs?per_page=100")["jobs"]
        require(any(re.search(rb" " + tree.encode() + rb"\s*$", api(f"actions/jobs/{job['id']}/logs", binary=True),
                              flags=re.MULTILINE) for job in jobs if job["name"] in ("Terraform certification", "contracts")),
                "Could not confirm the historical tree in retained gate logs.")
    return {"tag": args.tag, "commit": commit["sha"], "tree": tree, "policy_version": policy,
            "run": run["html_url"], "release": release["html_url"], "publisher_id": release["author"]["id"],
            "certificate_asset_id": assets[0]["id"] if assets else None, "proposal_sha256": proposal_digest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("--repository", required=True)
    parser.add_argument("--host", default="github.com")
    parser.add_argument("--package", default=".")
    parser.add_argument("--changelog", default="CHANGELOG.md")
    parser.add_argument("--history", help="Reviewed inventory for old releases without a certificate")
    try:
        print(json.dumps(audit(parser.parse_args()), ensure_ascii=False))
    except (ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Audit denied: {error}\n")


if __name__ == "__main__":
    main()
