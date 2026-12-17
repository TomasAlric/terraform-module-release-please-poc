"""Offline controls using isolated Git and Terraform repositories."""

import json
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile
import unittest


KIT = Path(__file__).resolve().parents[2]
REVIEW = KIT / "review"


def command(directory, *args, env=None):
    return subprocess.check_output(args, cwd=directory, env=env, stderr=subprocess.PIPE).decode().strip()


def plan_summary(payload):
    result = subprocess.run(
        [sys.executable, "-B", str(REVIEW / "plan-summary.py")],
        input=payload, text=True, capture_output=True, check=True,
    )
    return json.loads(result.stdout)


class ContractReview(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        command(self.root, "git", "init", "-q")
        command(self.root, "git", "config", "user.name", "Review fixture")
        command(self.root, "git", "config", "user.email", "fixture@example.invalid")
        self.module = self.root / "modules" / "sample"
        self.module.mkdir(parents=True)

    def commit(self):
        command(self.root, "git", "add", ".")
        command(self.root, "git", "commit", "-qm", "Contract fixture")
        return command(self.root, "git", "rev-parse", "HEAD")

    def review(self, base, candidate, path="modules/sample"):
        return json.loads(command(
            self.root, sys.executable, "-B", str(REVIEW / "contract-delta.py"), base, candidate,
            "--package-path", path,
        ))

    def test_typed_changes_without_literals(self):
        main = self.module / "main.tf"
        main.write_text("""
variable "existing" {
  type    = string
  default = "fixture-private-text"
}
variable "removed" {
  type = string
}
output "identifier" {
  value = var.existing
}
""")
        before = self.commit()
        main.write_text("""
variable "existing" {
  type = string
  validation {
    condition     = length(var.existing) > 0
    error_message = "A value is required."
  }
}
variable "added" {
  type    = bool
  default = true
}
output "identifier" {
  value = upper(var.existing)
}
""")
        after = self.commit()
        self.assertEqual(self.review(before, after), {
            "schema": 1, "status": "observed", "changes": [
                {"kind": "output", "name": "identifier", "fields": ["value"]},
                {"kind": "variable", "name": "added", "fields": ["added", "optional"]},
                {"kind": "variable", "name": "existing", "fields": ["default", "validation", "required"]},
                {"kind": "variable", "name": "removed", "fields": ["removed"]},
            ],
        })
        self.assertEqual(self.review(before, before), {"schema": 1, "status": "observed", "changes": []})

    def test_immutable_refs_and_unsupported_configuration_fail_to_review(self):
        (self.module / "main.tf").write_text('variable "label" { type = string }\n')
        before = self.commit()
        review = {"schema": 1, "status": "review", "changes": []}
        self.assertEqual(self.review(before, "HEAD"), review)
        self.assertEqual(self.review(before, before, "modules/../modules"), review)
        (self.module / "override.tf").write_text('variable "label" { type = number }\n')
        self.assertEqual(self.review(before, self.commit()), review)
        (self.module / "override.tf").unlink()
        (self.module / "main.tf.json").write_text('{"variable":{"label":{"type":"number"}}}')
        self.assertEqual(self.review(before, self.commit()), review)
        (self.module / "main.tf.json").unlink()
        (self.module / "other.tf").symlink_to("main.tf")
        self.assertEqual(self.review(before, self.commit()), review)


class PlanReview(unittest.TestCase):
    def test_unknown_and_destructive_plans(self):
        base = {"format_version": "1.2", "complete": True, "errored": False, "applyable": True}
        address = 'terraform_data.example["fixture-customer-data"]'
        prefix = {"address": address, "type": "terraform_data", "mode": "managed"}
        replacement = {**prefix, "change": {"actions": ["delete", "create"], "after_unknown": {"id": True}}}
        deletion = {**prefix, "address": "terraform_data.old", "change": {"actions": ["delete"]}}
        plan = {**base, "resource_changes": [replacement, deletion]}
        result = plan_summary(json.dumps(plan))
        self.assertEqual(result["operations"], {"create": 0, "update": 0, "replace": 1, "delete": 1})
        self.assertEqual(result["status"], "review")
        self.assertEqual(result["reasons"], ["destructive_actions", "unknown_values"])
        self.assertNotIn("fixture-customer-data", json.dumps(result))
        for malformed in [
            {**plan, "complete": False}, {**plan, "resource_drift": [{"type": "terraform_data"}]},
            {**plan, "resource_changes": [replacement, replacement]},
            {**plan, "output_changes": {"output": {"actions": ["forget"]}}},
        ]:
            result = plan_summary(json.dumps(malformed))
            self.assertIsNone(result["operations"])
            self.assertEqual(result["kind"], "unknown")

    @unittest.skipUnless(shutil.which("terraform"), "Terraform CLI not available")
    def test_saved_binary_plan_with_terraform_data(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            env = dict(os.environ, CHECKPOINT_DISABLE="1", TF_IN_AUTOMATION="1")
            initial = 'resource "terraform_data" "example" { input = "fixture-previous" }\n'
            source = root / "main.tf"
            source.write_text(initial)

            def terraform(*args):
                return command(root, "terraform", *args, env=env)

            def saved_plan():
                terraform("plan", "-input=false", "-no-color", "-out=saved")
                return plan_summary(terraform("show", "-json", "saved"))

            terraform("init", "-backend=false", "-input=false", "-no-color")
            create = saved_plan()
            self.assertEqual(create["kind"], "resource_changes")
            self.assertEqual(create["operations"]["create"], 1)
            self.assertEqual(create["status"], "review")  # New resource has unresolved values.
            terraform("apply", "-input=false", "-no-color", "saved")
            self.assertEqual(saved_plan()["kind"], "no_op")

            source.write_text(initial + 'output "result" { value = "fixture-output" }\n')
            only_output = saved_plan()
            self.assertEqual(only_output["kind"], "output_only")
            self.assertEqual(only_output["output_operations"], {"create": 1, "update": 0, "delete": 0})
            self.assertNotIn("fixture-output", json.dumps(only_output))

            source.write_text(initial.replace("fixture-previous", "fixture-candidate"))
            update = saved_plan()
            self.assertEqual(update["operations"]["update"], 1)
            self.assertIn("input", update["resources"][0]["attributes"])
            self.assertNotIn("fixture-candidate", json.dumps(update))
            terraform("destroy", "-auto-approve", "-input=false", "-no-color")
            self.assertEqual(terraform("state", "list"), "")


if __name__ == "__main__":
    unittest.main()
