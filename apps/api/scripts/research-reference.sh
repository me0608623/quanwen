#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
node_modules/.bin/tsx scripts/research-reference.cjs "$dir"
"${R_BIN:-R}" --vanilla --slave -f scripts/research-reference.R --args "$dir"
/usr/bin/python3 scripts/research-reference.py "$dir"
