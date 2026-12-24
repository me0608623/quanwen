#!/usr/bin/env bash
set -euo pipefail
log=$(mktemp)
trap 'rm -f "$log"' EXIT
for i in 1 2 3; do
  bash scripts/isolated-postgres.sh stress 1000 unique receipts-only | tee -a "$log"
done
node_modules/.bin/tsx -e '
  const {latencyBudget} = require("./src/common/latency-budget");
  const samples = require("node:fs").readFileSync(process.argv[1],"utf8").split("\n")
    .filter(line => line.startsWith("{")).map(line => JSON.parse(line))
    .filter(r => r.name==="submit" && r.requests===1000 && r.conflicts===0).map(r => r.p95);
  const report = latencyBudget(samples);
  console.log({samples, ...report});
  if (!report.targetMet) console.log("::warning::Median submission P95 missed 500ms objective");
  if (!report.pass) process.exitCode = 1;
' "$log"
