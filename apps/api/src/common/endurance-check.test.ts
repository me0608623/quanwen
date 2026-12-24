import { describe, expect, it } from 'vitest';

import { checkEndurance, type EnduranceRow } from './endurance-check';

const KIB = 1024;

const fiveHours = (
  adjust: (row: EnduranceRow, i: number) => EnduranceRow = (row) => row,
): EnduranceRow[] =>
  Array.from({ length: 301 }, (_, i) =>
    adjust({ sec: i * 60, rss: 256 * KIB, requests: i + 1, errors: 0, p95: 20 }, i),
  );

describe('checkEndurance', () => {
  it('passes an exact 5h run with 301 samples', () => {
    expect(checkEndurance(fiveHours()).pass).toBe(true);
  });

  it('fails on sampling gaps over 90s', () => {
    const gapped = fiveHours((row, i) => (i > 150 ? { ...row, sec: row.sec + 60 } : row));
    expect(checkEndurance(gapped).pass).toBe(false);
  });

  it('fails when the run is too short', () => {
    expect(checkEndurance(fiveHours().slice(0, 300)).pass).toBe(false);
    expect(checkEndurance(fiveHours((row, i) => ({ ...row, sec: i * 59 }))).pass).toBe(false);
  });

  it('passes a plateau and rejects a leak', () => {
    const plateau = fiveHours((row, i) => ({ ...row, rss: (256 + (i % 2)) * KIB }));
    const leak = fiveHours((row, i) => ({ ...row, rss: (i >= 270 ? 384 : 256) * KIB }));
    expect(checkEndurance(plateau).pass).toBe(true);
    expect(checkEndurance(leak).pass).toBe(false);
  });

  it('fails on any error', () => {
    const errored = fiveHours((row, i) => (i === 100 ? { ...row, errors: 1 } : row));
    expect(checkEndurance(errored).pass).toBe(false);
  });

  it('fails on non-finite fields', () => {
    const nan = fiveHours((row, i) => (i === 5 ? { ...row, rss: Number.NaN } : row));
    expect(checkEndurance(nan).pass).toBe(false);
  });

  it('fails on non-increasing requests', () => {
    const flat = fiveHours((row) => ({ ...row, requests: 1 }));
    expect(checkEndurance(flat).pass).toBe(false);
  });
});
