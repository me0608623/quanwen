import { checkEndurance } from './endurance-check';

export type SoakSample = { sec: number; rss: number; requests: number; errors: number; p95: number };

export type SoakSummary = {
  pass: boolean;
  reason: string;
  seconds: number;
  requests: number;
  errors: number;
  samples: number;
  peakMiB: number | null;
  worstP95: number | null;
};

/** Summarizes a soak sample series; pass/fail comes from checkEndurance. */
export function summarizeSoak(rows: readonly SoakSample[]): SoakSummary {
  let peakRss = rows[0]?.rss ?? 0;
  let worstP95 = rows[0]?.p95 ?? 0;
  for (const row of rows) {
    if (row.rss > peakRss) peakRss = row.rss;
    if (row.p95 > worstP95) worstP95 = row.p95;
  }
  const last = rows[rows.length - 1];
  return {
    ...checkEndurance(rows),
    seconds: last?.sec ?? 0,
    requests: last?.requests ?? 0,
    errors: last?.errors ?? 0,
    samples: rows.length,
    peakMiB: rows.length > 0 ? Math.round((peakRss / 1024) * 10) / 10 : null,
    worstP95: rows.length > 0 ? worstP95 : null,
  };
}
