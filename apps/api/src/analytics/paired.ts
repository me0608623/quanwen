import { tDistTwoTailedP } from "./stats-math";

const Z975 = 1.959963984540054;

function inverseT(p: number, df: number): number {
  let lo = 0;
  let hi = 1e6;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (tDistTwoTailedP(mid, df) > p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface PairedResult {
  pearsonCI: [number, number] | null;
  paired: {
    difference: number;
    t: number;
    df: number;
    p: number;
    dz: number;
    ci: [number, number];
  } | null;
}

export function pairedInference(
  n: number,
  r: number | null,
  mean: number | null,
  sd: number | null,
  comparable: boolean
): PairedResult {
  if (!Number.isInteger(n) || !Number.isFinite(n) || n <= 0) {
    throw new RangeError("invalid n");
  }

  let pearsonCI: [number, number] | null = null;
  if (r !== null && Number.isFinite(r) && Math.abs(r) < 1 && n >= 4) {
    const z = Math.atanh(r);
    const se = 1 / Math.sqrt(n - 3);
    pearsonCI = [Math.tanh(z - Z975 * se), Math.tanh(z + Z975 * se)];
  }

  let paired: PairedResult["paired"] = null;
  if (
    comparable &&
    mean !== null &&
    sd !== null &&
    Number.isFinite(mean) &&
    Number.isFinite(sd) &&
    sd > 0 &&
    n >= 2
  ) {
    const df = n - 1;
    const se = sd / Math.sqrt(n);
    const t = (mean / se) as number;
    const p = tDistTwoTailedP(t, df);
    const dz = mean / sd;
    const crit = inverseT(0.05, df);
    const half = crit * se;
    paired = { difference: mean, t, df, p, dz, ci: [mean - half, mean + half] };
  }

  return { pearsonCI, paired };
}

export function holm(ps: number[]): number[] {
  if (!Array.isArray(ps) || ps.length === 0) {
    throw new RangeError("invalid input");
  }
  for (const p of ps) {
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1) {
      throw new RangeError("invalid input");
    }
  }
  const m = ps.length;
  const order = ps
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p - b.p || a.i - b.i);
  const adjusted: number[] = new Array(m);
  let running = 0;
  for (let k = 0; k < m; k++) {
    const raw = Math.min(1, (m - k) * order[k].p);
    running = Math.max(running, raw);
    adjusted[order[k].i] = running;
  }
  return adjusted;
}
