import { tDistTwoTailedP } from './stats-math';

// Equal-tailed 95% interval, estimated variance with n-1. Never substitute a
// population SD for the standard error of the mean.
export function meanEstimate(values: number[]) {
  const n = values.length;
  if (!n || !values.every(Number.isFinite)) return null;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : null;
  if (!Number.isFinite(mean) || (sd !== null && !Number.isFinite(sd))) return null;
  if (!sd) return { n, mean, sd, ci95: null };
  let lo = 0,
    hi = 16;
  for (let i = 0; i < 48; i++) {
    const t = (lo + hi) / 2;
    if (tDistTwoTailedP(t, n - 1) > 0.05) lo = t;
    else hi = t;
  }
  const margin = (((hi + lo) / 2) * sd) / Math.sqrt(n);
  return { n, mean, sd, ci95: [mean - margin, mean + margin] as [number, number] };
}

// Wilson score interval for ONE option. A multiple-choice item has one such
// interval per option, not a binomial model of the pooled checkmarks.
export function proportionInterval(k: number, n: number): [number, number] | null {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n < 1 || k < 0 || k > n) return null;
  const z = 1.959963984540054,
    p = k / n,
    d = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / d;
  const radius = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [k === 0 ? 0 : Math.max(0, center - radius), k === n ? 1 : Math.min(1, center + radius)];
}
