#!/usr/bin/env bash
# POC 02 Phase 3 & H50: Cross-Repository External Consumer Upgrade Certification
set -euo pipefail

ORIGIN_REF="${1:?Usage: run-external-consumer.sh <origin_ref> <target_ref> <expected_target_tree> <output_json> [module_repo_url]}"
TARGET_REF="${2:?Usage: run-external-consumer.sh <origin_ref> <target_ref> <expected_target_tree> <output_json> [module_repo_url]}"
EXPECTED_TARGET_TREE="${3:?Usage: run-external-consumer.sh <origin_ref> <target_ref> <expected_target_tree> <output_json> [module_repo_url]}"
OUTPUT_JSON="${4:?Usage: run-external-consumer.sh <origin_ref> <target_ref> <expected_target_tree> <output_json> [module_repo_url]}"
MODULE_REPO_URL="${5:-https://github.com/TomasAlric/abc-modules-ecs-cluster.git}"

CONSUMER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONSUMER_REPO_ROOT="$(cd "$CONSUMER_DIR/.." && pwd)"
CONSUMER_COMMIT_SHA="$(git -C "$CONSUMER_REPO_ROOT" rev-parse HEAD)"

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ecs-ext-consumer-XXXXXX")"
RESULT="FAIL"
IDEMPOTENCY="NOT_EXECUTED"
CLEANUP="PASS"
CRITICAL_PRESERVATION="NOT_EXECUTED"
FAILURE_REASON=""
ORIGIN_COMMIT_SHA=""
ORIGIN_TREE_SHA=""
TARGET_COMMIT_SHA=""
TARGET_TREE_SHA=""
LINEAGE_SHA256=""
CLUSTER_ID_SHA256=""
CP_ID_SHA256=""
MARKER_ID_SHA256=""
BASE_SERIAL=0
POST_SERIAL=0

cleanup() {
  local exit_code=$?
  if [[ -d "$WORK_DIR" && -f "$WORK_DIR/terraform.tfstate" ]]; then
    local rem
    rem="$(jq '.resources | length' "$WORK_DIR/terraform.tfstate" 2>/dev/null || echo 1)"
    if [[ "$rem" != "0" ]]; then
      if (cd "$WORK_DIR" && terraform destroy -auto-approve -input=false -no-color >/dev/null 2>&1); then
        rem="$(jq '.resources | length' "$WORK_DIR/terraform.tfstate" 2>/dev/null || echo 1)"
      fi
    fi
    if [[ "$rem" != "0" ]]; then
      write_tf "$ORIGIN_REF"
      if terraform -chdir="$WORK_DIR" init -input=false -no-color >/dev/null 2>&1 &&
         terraform -chdir="$WORK_DIR" destroy -auto-approve -input=false -no-color >/dev/null 2>&1; then
        rem="$(jq '.resources | length' "$WORK_DIR/terraform.tfstate")"
      fi
    fi
    if [[ "$rem" != "0" ]]; then
      CLEANUP="FAIL"
      FAILURE_REASON="${FAILURE_REASON:-Cleanup left $rem residual resources in external consumer state}"
    fi
  fi
  rm -rf "$WORK_DIR"
  if [[ "$exit_code" -ne 0 && "$RESULT" == "PASS" ]]; then
    RESULT="FAIL"
  fi
  if [[ "$CLEANUP" != "PASS" || "$IDEMPOTENCY" != "PASS" || "$CRITICAL_PRESERVATION" != "PASS" ]]; then
    RESULT="FAIL"
  fi
  jq -n \
    --arg result "$RESULT" \
    --arg consumer_repo "TomasAlric/terraform-module-release-please-poc" \
    --arg consumer_branch "poc/brownfield-external-consumer" \
    --arg consumer_commit_sha "$CONSUMER_COMMIT_SHA" \
    --arg module_repo_url "$MODULE_REPO_URL" \
    --arg origin_ref "$ORIGIN_REF" \
    --arg origin_commit_sha "$ORIGIN_COMMIT_SHA" \
    --arg origin_tree_sha "$ORIGIN_TREE_SHA" \
    --arg target_ref "$TARGET_REF" \
    --arg target_commit_sha "$TARGET_COMMIT_SHA" \
    --arg target_tree_sha "$TARGET_TREE_SHA" \
    --arg expected_target_tree "$EXPECTED_TARGET_TREE" \
    --arg lineage_sha256 "$LINEAGE_SHA256" \
    --arg cluster_id_sha256 "$CLUSTER_ID_SHA256" \
    --arg cp_id_sha256 "$CP_ID_SHA256" \
    --arg marker_id_sha256 "$MARKER_ID_SHA256" \
    --arg idempotency "$IDEMPOTENCY" \
    --arg cleanup "$CLEANUP" \
    --arg critical_preservation "$CRITICAL_PRESERVATION" \
    --arg failure_reason "$FAILURE_REASON" \
    --argjson base_serial "$BASE_SERIAL" \
    --argjson post_serial "$POST_SERIAL" \
    '{
      result: $result,
      consumer_repository: $consumer_repo,
      consumer_branch: $consumer_branch,
      consumer_commit_sha: $consumer_commit_sha,
      module_source_repository: $module_repo_url,
      origin_ref: $origin_ref,
      origin_commit_sha: $origin_commit_sha,
      origin_tree_sha: $origin_tree_sha,
      target_ref: $target_ref,
      target_commit_sha: $target_commit_sha,
      target_tree_sha: $target_tree_sha,
      expected_target_tree: $expected_target_tree,
      same_state_lineage_preserved: ($lineage_sha256 != ""),
      state_lineage_sha256: $lineage_sha256,
      serial_before: $base_serial,
      serial_after: $post_serial,
      critical_resource_preservation: $critical_preservation,
      cluster_id_sha256: $cluster_id_sha256,
      capacity_provider_id_sha256: $cp_id_sha256,
      workload_marker_id_sha256: $marker_id_sha256,
      post_upgrade_idempotency: $idempotency,
      cleanup: $cleanup,
      failure_reason: (if $failure_reason == "" then null else $failure_reason end)
    }' > "$OUTPUT_JSON"
}
trap cleanup EXIT

write_tf() {
  local ref="$1"
  local arch="arm64"
  if [[ "$ref" == "v6.0.0" || "$ref" == "v6.1.0" || "$ref" == "v6.1.1" ]]; then
    arch="x86_64"
  fi
  cat > "$WORK_DIR/main.tf" <<EOF
terraform {
  required_version = ">= 1.6.6, < 2.0.0"
}

module "ecs_cluster" {
  source = "git::${MODULE_REPO_URL}?ref=${ref}"

  cluster_name      = "ecs-consumer-test"
  capacity_provider = "EC2"
  architecture      = "${arch}"
  desired_capacity  = 2

  tags = {
    environment = "test"
  }
}

resource "terraform_data" "consumer_workload_marker" {
  input = {
    cluster_name   = module.ecs_cluster.cluster.name
    marker_token   = "ecs-external-consumer-marker-v1"
    origin_version = "${ORIGIN_REF}"
  }
}

output "cluster" {
  value = module.ecs_cluster.cluster
}

output "critical_ids" {
  value = module.ecs_cluster.critical_ids
}

output "workload_marker" {
  value = terraform_data.consumer_workload_marker.output
}
EOF
}

# 1. Provision baseline on ORIGIN_REF
write_tf "$ORIGIN_REF"
terraform -chdir="$WORK_DIR" init -input=false -no-color >/dev/null

origin_source="$(jq -r '.Modules[] | select(.Key=="ecs_cluster") | .Source' "$WORK_DIR/.terraform/modules/modules.json")"
if [[ "$origin_source" != "git::"*"?ref=${ORIGIN_REF}" || "$origin_source" == *"../.."* ]]; then
  FAILURE_REASON="Invalid origin module source ($origin_source); must be remote Git ref ${ORIGIN_REF}"
  exit 1
fi
ORIGIN_COMMIT_SHA="$(git -C "$WORK_DIR/.terraform/modules/ecs_cluster" rev-parse HEAD)"
ORIGIN_TREE_SHA="$(git -C "$WORK_DIR/.terraform/modules/ecs_cluster" rev-parse 'HEAD^{tree}')"

terraform -chdir="$WORK_DIR" validate -no-color >/dev/null
terraform -chdir="$WORK_DIR" plan -input=false -no-color -out=origin.tfplan >/dev/null
terraform -chdir="$WORK_DIR" apply -input=false -no-color origin.tfplan >/dev/null

base_lineage="$(jq -r '.lineage' "$WORK_DIR/terraform.tfstate")"
BASE_SERIAL="$(jq -r '.serial' "$WORK_DIR/terraform.tfstate")"
base_outputs="$(terraform -chdir="$WORK_DIR" output -json)"
base_cluster_id="$(echo "$base_outputs" | jq -r '.critical_ids.value.cluster_id')"
base_cp_id="$(echo "$base_outputs" | jq -r '.critical_ids.value.capacity_provider_id')"
base_marker_id="$(
  terraform -chdir="$WORK_DIR" show -json |
  jq -r '.values.root_module.resources[] | select(.address=="terraform_data.consumer_workload_marker") | .values.id'
)"

# 2. Upgrade in-place on SAME Terraform state to TARGET_REF
write_tf "$TARGET_REF"
terraform -chdir="$WORK_DIR" init -upgrade -input=false -no-color >/dev/null

target_source="$(jq -r '.Modules[] | select(.Key=="ecs_cluster") | .Source' "$WORK_DIR/.terraform/modules/modules.json")"
if [[ "$target_source" != "git::"*"?ref=${TARGET_REF}" || "$target_source" == *"../.."* ]]; then
  FAILURE_REASON="Invalid target module source ($target_source); must be remote Git ref ${TARGET_REF}"
  exit 1
fi
TARGET_COMMIT_SHA="$(git -C "$WORK_DIR/.terraform/modules/ecs_cluster" rev-parse HEAD)"
TARGET_TREE_SHA="$(git -C "$WORK_DIR/.terraform/modules/ecs_cluster" rev-parse 'HEAD^{tree}')"

if [[ "$TARGET_TREE_SHA" != "$EXPECTED_TARGET_TREE" ]]; then
  FAILURE_REASON="Downloaded target tree ($TARGET_TREE_SHA) differs from expected certified tree ($EXPECTED_TARGET_TREE)"
  exit 1
fi

terraform -chdir="$WORK_DIR" validate -no-color >/dev/null
terraform -chdir="$WORK_DIR" plan -input=false -no-color -out=upgrade.tfplan >/dev/null
terraform -chdir="$WORK_DIR" show -json upgrade.tfplan > "$WORK_DIR/upgrade-plan.json"

# 3. Verify zero replace/delete on critical resources before apply
if ! jq -e '
  [.resource_changes[]? |
   select(.address == "module.ecs_cluster.terraform_data.ecs_cluster" or
          .address == "module.ecs_cluster.terraform_data.capacity_provider" or
          .address == "terraform_data.consumer_workload_marker") |
   select((.change.actions | index("delete")) != null)] | length == 0
' "$WORK_DIR/upgrade-plan.json" >/dev/null; then
  CRITICAL_PRESERVATION="FAIL"
  FAILURE_REASON="Critical ECS resource scheduled for replacement or deletion in external consumer upgrade plan"
  exit 1
fi

terraform -chdir="$WORK_DIR" apply -input=false -no-color upgrade.tfplan >/dev/null

post_lineage="$(jq -r '.lineage' "$WORK_DIR/terraform.tfstate")"
POST_SERIAL="$(jq -r '.serial' "$WORK_DIR/terraform.tfstate")"
post_outputs="$(terraform -chdir="$WORK_DIR" output -json)"
post_cluster_id="$(echo "$post_outputs" | jq -r '.critical_ids.value.cluster_id')"
post_cp_id="$(echo "$post_outputs" | jq -r '.critical_ids.value.capacity_provider_id')"
post_marker_id="$(
  terraform -chdir="$WORK_DIR" show -json |
  jq -r '.values.root_module.resources[] | select(.address=="terraform_data.consumer_workload_marker") | .values.id'
)"

if [[ "$post_lineage" != "$base_lineage" ]]; then
  FAILURE_REASON="State lineage changed during external consumer upgrade"
  exit 1
fi
if [[ "$post_cluster_id" != "$base_cluster_id" || "$post_cp_id" != "$base_cp_id" || "$post_marker_id" != "$base_marker_id" ]]; then
  CRITICAL_PRESERVATION="FAIL"
  FAILURE_REASON="Critical resource ID changed during external consumer upgrade"
  exit 1
fi

echo "$post_outputs" | jq -e '
  .cluster.value.name == "ecs-consumer-test" and
  .cluster.value.capacity_provider == "EC2" and
  .cluster.value.architecture == "arm64" and
  .cluster.value.desired_capacity == 2 and
  .cluster.value.tags.environment == "test"
' >/dev/null

CRITICAL_PRESERVATION="PASS"

# 4. Post-upgrade idempotency
idemp_rc=0
terraform -chdir="$WORK_DIR" plan -detailed-exitcode -input=false -no-color >/dev/null || idemp_rc=$?
if [[ "$idemp_rc" -ne 0 ]]; then
  IDEMPOTENCY="FAIL"
  FAILURE_REASON="External consumer post-upgrade idempotency plan exited with $idemp_rc"
  exit 1
fi

IDEMPOTENCY="PASS"

# 5. Cleanup
terraform -chdir="$WORK_DIR" destroy -auto-approve -input=false -no-color >/dev/null
rem_after="$(jq '.resources | length' "$WORK_DIR/terraform.tfstate")"
if [[ "$rem_after" != "0" ]]; then
  CLEANUP="FAIL"
  FAILURE_REASON="Destroy left $rem_after resources in external consumer state"
  exit 1
fi

LINEAGE_SHA256="$(printf '%s' "$post_lineage" | shasum -a 256 | awk '{print $1}')"
CLUSTER_ID_SHA256="$(printf '%s' "$post_cluster_id" | shasum -a 256 | awk '{print $1}')"
CP_ID_SHA256="$(printf '%s' "$post_cp_id" | shasum -a 256 | awk '{print $1}')"
MARKER_ID_SHA256="$(printf '%s' "$post_marker_id" | shasum -a 256 | awk '{print $1}')"
RESULT="PASS"
echo "External consumer upgrade PASS: ${ORIGIN_REF} (${ORIGIN_COMMIT_SHA:0:7}) -> ${TARGET_REF} (${TARGET_COMMIT_SHA:0:7})"
