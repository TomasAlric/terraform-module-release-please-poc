#!/usr/bin/env bash
set -euo pipefail
kit="${1:?Specify the shared kit directory}"
request="${2:?Specify the certification request}"
scenario="${3:?Specify the configured matrix scenario}"
output="${4:?Specify a new report path}"
executor="$(dirname "${BASH_SOURCE[0]}")/../tests/run-ecs.sh"
exec bash "$kit/adapters/run.sh" "ecs" "$request" "$scenario" "$executor" "$output"
