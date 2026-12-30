// Descriptive Wilson score interval, independent binomial observations assumed.
export function interval(success: number, n: number) {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(success) || n < 1 || success < 0 || success > n)
    return null;
  const z = 1.96,
    p = success / n,
    d = 1 + (z * z) / n,
    c = (p + (z * z) / (2 * n)) / d,
    h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.round(Math.max(0, c - h) * 1000) / 10, Math.round(Math.min(1, c + h) * 1000) / 10];
}
export function evidence(rows: { status: string; seconds: number | null }[]) {
  const valid = rows.filter((r) => r.status === 'submitted' || r.status === 'rewarded');
  const n = valid.length + rows.filter((r) => r.status === 'rejected').length;
  const sorted = valid
    .map((r) => r.seconds)
    .filter((s): s is number => Number.isSafeInteger(s) && Number(s) > 0)
    .sort((a, b) => a - b);
  const quantile = (p: number) => {
    const i = (sorted.length - 1) * p,
      j = Math.floor(i);
    return Math.round(sorted[j]! + (sorted[Math.ceil(i)]! - sorted[j]!) * (i - j));
  };
  return {
    accepted: valid.length,
    decided: n,
    range: interval(valid.length, n),
    timed: sorted.length,
    quartiles: sorted.length >= 5 ? [quantile(0.25), quantile(0.5), quantile(0.75)] : null,
  };
}
