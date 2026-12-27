const SEVERITIES = ['critical', 'high', 'moderate', 'low', 'info'];

const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function auditSummary(report) {
  if (!isObject(report)) {
    throw new Error('Malformed audit report');
  }
  if (report.error !== undefined) {
    throw new Error('Audit report contains an error');
  }
  const { metadata, advisories } = report;
  if (!isObject(metadata)) {
    throw new Error('Missing audit metadata');
  }
  if (!Number.isSafeInteger(metadata.totalDependencies) || metadata.totalDependencies <= 0) {
    throw new Error('metadata.totalDependencies must be a positive safe integer');
  }
  if (!isObject(metadata.vulnerabilities)) {
    throw new Error('Missing metadata.vulnerabilities');
  }
  const counts = {};
  for (const s of SEVERITIES) {
    if (!isCount(metadata.vulnerabilities[s])) {
      throw new Error(`metadata.vulnerabilities.${s} must be a nonnegative safe integer`);
    }
    counts[s] = metadata.vulnerabilities[s];
  }
  if (!isObject(advisories)) {
    throw new Error('advisories must be a map');
  }
  const tally = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const advisory of Object.values(advisories)) {
    if (!isObject(advisory) || !SEVERITIES.includes(advisory.severity)) {
      throw new Error('Advisory has an unknown severity');
    }
    // One advisory can cover several installed versions (one finding each).
    if (advisory.findings !== undefined &&
        (!Array.isArray(advisory.findings) || !advisory.findings.length)) {
      throw new Error('Malformed advisory findings');
    }
    tally[advisory.severity] += advisory.findings?.length ?? 1;
  }
  for (const s of SEVERITIES) {
    if (tally[s] !== counts[s]) {
      throw new Error(`Advisory count mismatch for severity ${s}`);
    }
  }
  return {
    blocked: counts.high + counts.critical > 0,
    critical: counts.critical,
    high: counts.high,
    moderate: counts.moderate,
    low: counts.low,
    info: counts.info,
  };
}
