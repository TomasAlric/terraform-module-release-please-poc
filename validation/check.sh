#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PYTHONDONTWRITEBYTECODE=1
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

python3 kit/export.py central --output "$tmp/shared" --preview
test ! -e "$tmp/shared"
python3 kit/export.py central --output "$tmp/shared"
python3 kit/export.py module --output "$tmp/module"
if python3 kit/export.py module --output "$tmp/conflict" --against "$tmp/module"; then
  echo 'Export accepted an existing installation path' >&2
  exit 1
fi
test ! -e "$tmp/conflict"
if python3 kit/export.py central --output "$tmp/shared"; then
  echo 'Export accepted an existing output path' >&2
  exit 1
fi
python3 - "$tmp" <<'PY'
import importlib.util
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location("export", "kit/export.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
root = Path(sys.argv[1])
for name, expected in [("shared", module.CENTRAL), ("module", module.MODULE)]:
    destination = root / name
    actual = {file.relative_to(destination).as_posix() for file in destination.rglob("*") if file.is_file()}
    assert actual == set(expected), (name, actual ^ set(expected))
    assert not any(Path(file).suffix == ".tf" or Path(file).name in ("CHANGELOG.md", ".release-please-manifest.json") for file in actual)
PY

(cd "$tmp/shared/kit/release" && npm ci --ignore-scripts --no-audit --no-fund)
export KIT_ROOT="$tmp/shared/kit"
node kit/release/tests/brownfield.cjs
node kit/release/tests/integrity.cjs
node kit/release/tests/compact-comment.cjs
node kit/release/tests/recovery.cjs
node --test kit/release/tests/publication-state.cjs kit/release/tests/candidate-intake.cjs
python3 kit/release/tests/evidence.py
python3 "$KIT_ROOT/certification/analyze-plan.py" --help >/dev/null
bash -n "$tmp/module/.release/adapters/eks.sh" "$tmp/module/.release/adapters/ecs.sh"
for adapter in eks ecs; do
  jq -n --arg adapter "$adapter" '{schema:1,adapter:$adapter,candidate:{source:"git::https://example.invalid/module.git?ref=candidate"},matrix:[{id:"cluster"}]}' > "$tmp/input.json"
  if bash "$tmp/module/.release/adapters/$adapter.sh" "$KIT_ROOT" "$tmp/input.json" cluster "$tmp/no-report.json"; then
    echo 'An adapter passed without its real executor' >&2
    exit 1
  fi
  test ! -e "$tmp/no-report.json"
done
echo 'PASS: exported central kit and module templates'
