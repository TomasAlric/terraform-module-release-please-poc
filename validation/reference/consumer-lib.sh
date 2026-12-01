#!/usr/bin/env bash
# Verify the isolated Git checkout created by the Terraform module installer.
verify_download() {
  local directory="$1" expected_ref="$2" expected_commit="$3" expected_tree="$4"
  local module_dir recorded_source top commit tree
  module_dir="$directory/.terraform/modules/cluster"
  recorded_source="$(jq -er '.Modules[] | select(.Key=="cluster") | .Source' "$directory/.terraform/modules/modules.json")" || return
  [[ "$recorded_source" == "git::${REPO_URL}?ref=${expected_ref}" ]] || return 1
  # Prevent Git from silently resolving a parent checkout.
  [[ -e "$module_dir/.git" ]] || return 1
  top="$(cd "$module_dir" && pwd -P)" || return
  [[ "$(git -C "$module_dir" rev-parse --show-toplevel)" == "$top" ]] || return 1
  commit="$(git -C "$module_dir" rev-parse HEAD)" || return
  tree="$(git -C "$module_dir" rev-parse 'HEAD^{tree}')" || return
  [[ "$commit" == "$expected_commit" && "$tree" == "$expected_tree" ]] || return 1
  jq -cn --arg source "$recorded_source" --arg commit "$commit" --arg tree "$tree" '{source:$source,commit:$commit,tree:$tree}'
}

hash_file() {
  python3 -c 'import hashlib, pathlib, sys; print(hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest())' "$1"
}
