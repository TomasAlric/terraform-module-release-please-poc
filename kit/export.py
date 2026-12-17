#!/usr/bin/env python3
"""Export only the allowlisted kit or consumer templates to a new directory."""
import argparse
from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[1]
CENTRAL = (
    ".github/actions/load-terraform-release/action.yml",
    ".github/workflows/terraform-release.yml",
    "kit/adapters/run.sh",
    "kit/certification/aggregate-gate.py",
    "kit/certification/analyze-plan.py",
    "kit/release/audit-release.py",
    "kit/release/baseline.cjs",
    "kit/release/candidate.cjs",
    "kit/release/candidate-intake.cjs",
    "kit/release/comment.cjs",
    "kit/release/compact-comment.cjs",
    "kit/release/context.cjs",
    "kit/release/engine.cjs",
    "kit/release/inventory.cjs",
    "kit/release/locate-evidence.py",
    "kit/release/package.json",
    "kit/release/package-lock.json",
    "kit/release/policy.cjs",
    "kit/release/preview.cjs",
    "kit/release/publication-state.cjs",
    "kit/release/publication.cjs",
    "kit/release/rc.cjs",
    "kit/release/verify.py",
    "kit/release/workflow.cjs",
    "kit/review/contract-delta.py",
    "kit/review/plan-summary.py",
    "kit/review/requirements.txt",
)
MODULE = (
    ".github/workflows/candidate.yml",
    ".github/workflows/certification-comment.yml",
    ".github/workflows/ci.yml",
    ".github/workflows/release-please.yml",
    ".release/adapters/eks.sh",
    ".release/adapters/ecs.sh",
    ".release/brownfield.json.example",
    ".release/installation.json",
    ".release-please-manifest.json.example",
    "release-please-config.json",
)


def export(kind, output, target, preview):
    files, base = (CENTRAL, ROOT) if kind == "central" else (MODULE, ROOT / "kit/templates/module")
    if output.exists() or output.is_symlink():
        raise ValueError(f"Output must be a new directory: {output}")
    if target and not target.is_dir():
        raise ValueError(f"Comparison directory does not exist: {target}")
    conflicts = []
    for name in files:
        path = Path(name)
        source = base / path
        if not source.is_file() or source.is_symlink():
            raise ValueError(f"Missing or unsafe export source: {source}")
        if target:
            for part in list(reversed(path.parents)) + [path]:
                destination = target / part
                is_conflict = destination.is_symlink() or (
                    destination.exists() and (part == path or not destination.is_dir())
                )
                if is_conflict:
                    conflicts.append(name)
                    break
        print(name, "[conflict]" if name in conflicts else "")
    if conflicts:
        raise ValueError("Existing destination configuration requires a reviewed manual merge.")
    if preview:
        return
    output.mkdir(parents=True, exist_ok=False)
    for name in files:
        path = Path(name)
        destination = output / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(base / path, destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("central", "module"))
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--against", type=Path, help="check an existing destination for conflicts")
    parser.add_argument("--preview", action="store_true")
    args = parser.parse_args()
    try:
        export(args.kind, args.output, args.against, args.preview)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
