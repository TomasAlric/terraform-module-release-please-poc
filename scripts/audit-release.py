#!/usr/bin/env python3
"""Audit a release of this repository's reference module."""
import json
from pathlib import Path
import sys
from urllib.parse import urlparse

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "kit/release"))
from runpy import run_path

config = json.loads((root / ".release/installation.json").read_text())
sys.argv += ["--repository", config["github"]["repository"], "--host", urlparse(config["github"]["server"]).hostname,
             "--history", str(root / "validation/history/releases-without-certificate.json")]
run_path(str(root / "kit/release/audit-release.py"), run_name="__main__")
