#!/usr/bin/env bash
# The module's protected adapter maps its existing executor to the report contract.
set -euo pipefail

adapter="${1:?Specify eks or ecs}"
request="${2:?Provide the certification request JSON}"
scenario="${3:?Provide the scenario ID}"
executor="${4:?Provide the reviewed executor path}"
report="${5:?Provide a new report path}"
case "$adapter" in eks|ecs) ;; *) echo 'Unknown cluster adapter' >&2; exit 2 ;; esac
[[ -x "$executor" && ! -e "$report" ]] || { echo 'Certification executor unavailable or output path already exists' >&2; exit 2; }
jq -e --arg adapter "$adapter" --arg scenario "$scenario" '
  .schema == 1 and .adapter == $adapter and .candidate.source != null and
  (.matrix | map(select(.id == $scenario)) | length == 1)
' "$request" >/dev/null
"$executor" "$request" "$scenario" "$report"
jq -e --arg scenario "$scenario" '
  type == "array" and length == 1 and .[0].id == $scenario and .[0].producer != null
' "$report" >/dev/null
