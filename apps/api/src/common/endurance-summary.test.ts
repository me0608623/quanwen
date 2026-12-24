import { describe, expect, it } from 'vitest';
import { summarizeSoak } from './endurance-summary';
type Row = { sec: number; rss: number; requests: number; errors: number; p95: number };
const row = (sec: number, over: Partial<Row> = {}): Row => ({ sec, rss: 512 * 1024, requests: sec * 10, errors: 0, p95: 100, ...over });
const soak = (n: number): Row[] => Array.from({ length: n }, (_, i) => row(i * 60));
describe('summarizeSoak', () => {
  it('summarizes a full 5h soak at 60s cadence', () => {
    expect(summarizeSoak(soak(301))).toMatchObject({ pass: true, seconds: 18000, requests: 180000, errors: 0, samples: 301, peakMiB: 512, worstP95: 100 });
  });
  it('returns zeros and nulls for an empty run', () => {
    expect(summarizeSoak([])).toMatchObject({ pass: false, seconds: 0, requests: 0, errors: 0, samples: 0, peakMiB: null, worstP95: null });
  });
  it('rejects a sampling gap over 90s', () => {
    const rows = soak(301); rows[300] = row(rows[299].sec + 120);
    expect(summarizeSoak(rows).pass).toBe(false);
  });
  it('reports cumulative errors and fails', () => {
    const rows = soak(301); rows[300] = row(18000, { errors: 3 });
    expect(summarizeSoak(rows)).toMatchObject({ pass: false, errors: 3, samples: 301 });
  });
  it('captures a single spike as peak values', () => {
    const rows = soak(301); rows[150] = row(9000, { rss: 2048.5 * 1024, p95: 900 });
    expect(summarizeSoak(rows)).toMatchObject({ peakMiB: 2048.5, worstP95: 900, seconds: 18000 });
  });
});
