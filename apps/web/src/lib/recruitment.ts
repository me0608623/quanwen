// Pure function library: recruitment quota allocation and incentive calculation, does not modify input arguments

export interface GapResult {
  goals: number[];
  missing: number[];
  extra: number;
}

export interface IncentiveResult {
  points: number;
  budget: number;
}

const isInt = (n: number): boolean => Number.isInteger(n);

/** Largest remainder method for target allocation (smaller index takes priority on equal remainder), and reports the gap for each group */
export function gaps(counts: number[], shares: number[], target: number): GapResult | null {
  if (!Array.isArray(counts) || !Array.isArray(shares)) return null;
  const n = counts.length;
  if (n < 2 || n > 20 || shares.length !== n) return null;
  if (!isInt(target) || target < 1 || target > 1_000_000) return null;
  if (!counts.every((c) => isInt(c) && c >= 0)) return null;
  if (!shares.every((s) => isInt(s) && s >= 0 && s <= 100)) return null;
  if (shares.reduce((a, b) => a + b, 0) !== 100) return null;

  const goals = shares.map((s) => Math.floor((target * s) / 100));
  const left = target - goals.reduce((a, b) => a + b, 0);
  shares
    .map((s, i) => ({ i, rem: (target * s) % 100 }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i)
    .slice(0, left)
    .forEach(({ i }) => {
      goals[i] += 1;
    });

  const missing = goals.map((g, i) => Math.max(0, g - counts[i]));
  const sumCounts = counts.reduce((a, b) => a + b, 0);
  const sumMissing = missing.reduce((a, b) => a + b, 0);
  return { goals, missing, extra: sumCounts + sumMissing - target };
}

/** 5 points per minute, budget is points multiplied by remaining quota */
export function incentive(minutes: number, remaining: number): IncentiveResult | null {
  if (!isInt(minutes) || minutes < 1 || minutes > 60) return null;
  if (!isInt(remaining) || remaining < 1 || remaining > 1_000_000) return null;
  return { points: minutes * 5, budget: minutes * 5 * remaining };
}
