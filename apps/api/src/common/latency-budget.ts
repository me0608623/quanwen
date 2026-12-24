export interface LatencyBudget {
  median: number;
  worst: number;
  targetMet: boolean;
  pass: boolean;
}

export function latencyBudget(samples: number[]): LatencyBudget {
  if (samples.length !== 3 || samples.some((s) => !Number.isFinite(s) || s <= 0)) {
    throw new RangeError("latencyBudget requires exactly 3 finite positive p95 durations in ms");
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[1] ?? Number.NaN;
  const worst = sorted[2] ?? Number.NaN;
  return {
    median,
    worst,
    targetMet: median < 500,
    pass: median <= 750 && worst <= 1200,
  };
}

export function retryDelay(attempt: number, random: number = Math.random()): number | null {
  if (attempt !== 1 && attempt !== 2) {
    return null;
  }
  const unit = Number.isFinite(random) ? Math.min(1, Math.max(0, random)) : 0;
  return (attempt === 1 ? 60 : 180) + Math.floor(unit * 15);
}
