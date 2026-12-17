#!/usr/bin/env python3
"""Compare Terraform declarations from two commit SHAs without checking them out."""

import argparse
from io import StringIO
import json
import re
import subprocess

import hcl2


SHA = re.compile(r"[a-f0-9]{40}")
NAME = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}")
MODULE_PATH = re.compile(r"[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*")
HCL_FILE = re.compile(rb"[A-Za-z0-9_.-]{1,90}\.tf")
FIELDS = {
    "variable": {"type", "default", "validation", "nullable", "sensitive", "ephemeral",
                 "description", "deprecated", "const"},
    "output": {"type", "value", "sensitive", "ephemeral", "description", "deprecated",
               "precondition", "depends_on"},
}
MAX_FILES = 24
MAX_FILE_BYTES = 128_000
MAX_CHANGES = 24


def git(*args):
    return subprocess.check_output(
        ["git", "--no-replace-objects", *args], stderr=subprocess.DEVNULL, timeout=8
    )


def package_tree(commit, package_path):
    if not SHA.fullmatch(commit) or git("cat-file", "-t", commit).strip() != b"commit":
        raise ValueError("Expected an immutable commit SHA")
    if package_path == ".":
        return commit
    if not MODULE_PATH.fullmatch(package_path) or any(
        part.lower() in {".git", ".", ".."} for part in package_path.split("/")
    ):
        raise ValueError("Unsupported package path")
    tree = git("rev-parse", "--verify", commit + ":" + package_path).decode("ascii").strip()
    if not SHA.fullmatch(tree) or git("cat-file", "-t", tree).strip() != b"tree":
        raise ValueError("Expected a module directory")
    return tree


def read_declarations(commit, package_path):
    tracked = git("ls-tree", "-z", package_tree(commit, package_path)).split(b"\0")
    files = []
    for record in filter(None, tracked):
        entry, name = record.split(b"\t", 1)
        if not name.endswith((b".tf", b".tf.json")):
            continue
        mode, kind, oid = entry.decode("ascii").split()
        if (
            not HCL_FILE.fullmatch(name)
            or name == b"override.tf"
            or name.endswith(b"_override.tf")
            or (mode, kind) != ("100644", "blob")
            or not SHA.fullmatch(oid)
        ):
            raise ValueError("Unsupported Terraform file")
        files.append(oid)
    if len(files) > MAX_FILES:
        raise ValueError("Too many Terraform files")

    values = {}
    for oid in files:
        if int(git("cat-file", "-s", oid)) > MAX_FILE_BYTES:
            raise ValueError("Terraform file exceeds the review limit")
        document = hcl2.load(StringIO(git("cat-file", "blob", oid).decode()))
        for kind, allowed_fields in FIELDS.items():
            for block in document.get(kind, []):
                for name, attributes in block.items():
                    key = kind, name
                    if not NAME.fullmatch(name) or key in values or attributes.keys() - allowed_fields:
                        raise ValueError("Unexpected public declaration")
                    values[key] = attributes
    return values


def compare(before, after):
    changes = []
    for kind, name in sorted(before.keys() | after.keys()):
        key = kind, name
        if key not in after:
            fields = ["removed"]
        elif key not in before:
            fields = ["added"]
            if kind == "variable":
                fields.append("optional" if "default" in after[key] else "required")
        else:
            original, current = before[key], after[key]
            fields = [
                field for field in sorted(original.keys() | current.keys())
                if field not in original or field not in current
                or json.dumps(original[field], sort_keys=True) != json.dumps(current[field], sort_keys=True)
            ]
            if kind == "variable" and ("default" in original) != ("default" in current):
                fields.append("optional" if "default" in current else "required")
        if fields:
            changes.append({"kind": kind, "name": name, "fields": fields})
    if len(changes) > MAX_CHANGES:
        raise ValueError("Too many declaration changes")
    return changes


def summarize(stable, candidate, package_path):
    try:
        changes = compare(read_declarations(stable, package_path), read_declarations(candidate, package_path))
    except Exception:
        # Parser and Git errors can include candidate data. Keep the diagnostic fixed.
        return {"schema": 1, "status": "review", "changes": []}
    return {"schema": 1, "status": "observed", "changes": changes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stable")
    parser.add_argument("candidate")
    parser.add_argument("--package-path", default=".")
    args = parser.parse_args()
    print(json.dumps(summarize(args.stable, args.candidate, args.package_path)))


if __name__ == "__main__":
    main()
