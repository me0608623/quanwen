// local-outliers.ts
// Unsupervised exact 1-D k-means (k=2) for quality-audit support. Local only, no network.
// Output is advisory context only: it must never determine rewards or approval.
export type ClusterResult = { low: number; high: number; split: number; size: number; lowCount: number };

const MAX_INPUT = 1000;
const MIN_SAMPLES = 20;
const MIN_CLUSTER = 3;
const MIN_MEAN_GAP = 15;
const TIE_EPS = 1e-6; // SSE differences below this count as ties, so the earliest cut wins despite float rounding

const round1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * Splits valid scores (finite numbers in 0..100) into the two clusters that minimise
 * within-cluster SSE. Returns null when no admissible split exists.
 */
export function cluster(values: unknown[]): ClusterResult | null {
  if (!Array.isArray(values) || values.length > MAX_INPUT) return null; // oversize input is rejected, not truncated
  const xs = values
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100)
    .sort((a, b) => a - b); // fresh array: the input is never mutated
  const n = xs.length;
  if (n < MIN_SAMPLES) return null;

  // Prefix sums over the sorted copy: sum[i] / sq[i] cover xs[0..i).
  const sum = new Float64Array(n + 1);
  const sq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    sum[i + 1] = sum[i] + xs[i];
    sq[i + 1] = sq[i] + xs[i] * xs[i];
  }
  const sse = (a: number, b: number): number => sq[b] - sq[a] - (sum[b] - sum[a]) ** 2 / (b - a);

  let best = -1;
  let bestSse = Infinity;
  for (let k = MIN_CLUSTER; k <= n - MIN_CLUSTER; k++) {
    if (xs[k] === xs[k - 1]) continue; // cuts fall only between distinct values
    const s = sse(0, k) + sse(k, n);
    if (s < bestSse - TIE_EPS) {
      bestSse = s;
      best = k;
    }
  }
  if (best < 0) return null; // constant input: no boundary between distinct values

  const k = best;
  const lowMean = sum[k] / k;
  const highMean = (sum[n] - sum[k]) / (n - k);
  if (highMean - lowMean < MIN_MEAN_GAP) return null;
  return {
    low: round1(lowMean),
    high: round1(highMean),
    split: (xs[k - 1] + xs[k]) / 2,
    size: n,
    lowCount: k,
  };
}
