import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { parse } from "yaml";
import { verifySources } from "./audit-lock.mjs";
import { auditSummary } from "./audit-policy.mjs";

// An external tarball may not appear in the registry advisory feed. Require
// explicit review of both its source and integrity whenever upgrading SheetJS.
const source = "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz";
const digest = "sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==";
const read = path => readFileSync(path, "utf8");
// Treat malformed configuration as a failure. Some parser diagnostics
// include chunks of the original input, so only emit a fixed error.
function parseConfig(path, yaml = false) {
  try {
    const data = yaml
      ? parse(read(path), { maxAliasCount: 0, uniqueKeys: true, logLevel: "error" })
      : JSON.parse(read(path));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* emit a static error below */ }
  throw new Error("Invalid audit configuration file");
}

const root = parseConfig("package.json");
const workspace = parseConfig("pnpm-workspace.yaml", true);
const lock = parseConfig("pnpm-lock.yaml", true);
if (Object.hasOwn(root.pnpm ?? {}, "auditConfig") || Object.hasOwn(workspace, "auditConfig")) {
  throw new Error("Review audit configuration before allowing suppressions");
}
if (!workspace.overrides || !isDeepStrictEqual(root.pnpm?.overrides, workspace.overrides) ||
    !isDeepStrictEqual(lock.overrides, workspace.overrides)) {
  throw new Error("Dependency overrides differ between pnpm versions");
}
const count = verifySources(lock, parseConfig("apps/api/package.json"), source, digest);
console.log("Reviewed package resolutions", count);

// Request every severity. Filtering the JSON hides advisory entries but
// leaves their counts in metadata. Do not print untrusted registry text.
const run = spawnSync("pnpm", ["audit", "--json", "--audit-level", "info"], {
  encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024,
});
if (run.error || ![0, 1].includes(run.status)) throw new Error("Audit process failed");
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  throw new Error("No valid audit JSON received");
}
const summary = auditSummary(report);
console.log(JSON.stringify(summary));
const entries = Object.values(report.advisories);
if (summary.blocked) {
  for (const entry of entries) {
    if (["high", "critical"].includes(entry.severity)) {
      console.error("Blocked package", String(entry.module_name).replace(/[^a-z0-9@./_-]/gi, "").slice(0, 180));
    }
  }
  throw new Error("High or critical vulnerabilities detected");
}
if (run.status !== Number(entries.length > 0)) throw new Error("Inconsistent audit exit status");
