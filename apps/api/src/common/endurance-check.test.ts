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

  it('passes with exactly +65536 KiB in all samples past 16200s', () => {
    const rows = fiveHours((row) =>
      row.sec >= 16200 ? { ...row, rss: row.rss + 65536 } : row,
    );
    expect(checkEndurance(rows).pass).toBe(true);
  });

  it('fails with leak at +65537 KiB on the same rows', () => {
    const rows = fiveHours((row) =>
      row.sec >= 16200 ? { ...row, rss: row.rss + 65537 } : row,
    );
    const result = checkEndurance(rows);
    expect(result.pass).toBe(false);
    expect(result.reason).toBe('leak');
  });

  it('passes with an exact 90s gap', () => {
    const rows = fiveHours((row, i) =>
      i === 11 ? { ...row, sec: row.sec + 30 } : row,
    );
    expect(checkEndurance(rows).pass).toBe(true);
  });

  it('fails with gap on a 91s gap', () => {
    const rows = fiveHours((row, i) =>
      i === 11 ? { ...row, sec: row.sec + 31 } : row,
    );
    const result = checkEndurance(rows);
    expect(result.pass).toBe(false);
    expect(result.reason).toBe('gap');
  });

  it('fails with errors on a non-final row even when later rows are zero', () => {
    const rows = fiveHours((row, i) =>
      i === 5 ? { ...row, errors: 1 } : { ...row, errors: 0 },
    );
    const result = checkEndurance(rows);
    expect(result.pass).toBe(false);
    expect(result.reason).toBe('errors');
  });
});
