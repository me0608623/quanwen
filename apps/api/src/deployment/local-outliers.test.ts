import { describe, expect, it } from 'vitest';
import { cluster } from './local-outliers';

const rep = (v: number, n: number): number[] => Array.from({ length: n }, () => v);
const seq = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const result = (low: number, high: number, split: number, size: number, lowCount: number) => ({
  low,
  high,
  split,
  size,
  lowCount,
});

describe('cluster (advisory context only)', () => {
  it('finds a clear separation regardless of input order', () => {
    const low = [14, 16, 18, 20, 20, 22, 24, 26, 18, 22, 20, 20]; // mean 20
    const high = [70, 74, 76, 78, 80, 80, 82, 84, 86, 88, 78, 80]; // mean 79.67
    expect(cluster([...high, ...low].reverse())).toEqual(result(20, 79.7, 48, 24, 12));
  });

  it('cuts only between distinct values when duplicates are present', () => {
    expect(cluster([...rep(10, 10), ...rep(90, 10)])).toEqual(result(10, 90, 50, 20, 10));
    expect(cluster([...rep(30, 7), ...rep(34, 6), ...rep(70, 7)])).toEqual(result(31.8, 70, 52, 20, 13));
  });

  it('keeps the first cut when two cuts tie', () => {
    const input = [...seq(20, 26), ...seq(50, 56), ...seq(80, 86)]; // three equal-spread groups
    expect(cluster(input)).toEqual(result(23, 68, 38, 21, 7));
  });

  it('drops invalid and missing entries, then requires 20 valid samples', () => {
    const valid = [...rep(10, 10), ...rep(90, 10)];
    const junk = ['70', NaN, Infinity, -Infinity, null, undefined, true, {}, -1, 101, 1e9];
    expect(cluster([...valid, ...junk, ...Array<unknown>(1)])).toEqual(result(10, 90, 50, 20, 10)); // trailing undefined is skipped too
    expect(cluster(valid.slice(0, 19))).toBeNull();
    expect(cluster(junk)).toBeNull();
  });

  it('rejects non-arrays and input over 1000 entries', () => {
    for (const bad of [null, undefined, 42, 'x']) expect(cluster(bad as unknown as unknown[])).toBeNull();
    expect(cluster([...rep(10, 501), ...rep(90, 500)])).toBeNull();
    expect(cluster([...rep(10, 500), ...rep(90, 500)])).toEqual(result(10, 90, 50, 1000, 500));
  });

  it('rejects constant input and low separation (mean gap < 15)', () => {
    expect(cluster(rep(42, 25))).toBeNull();
    expect(cluster(seq(0, 19))).toBeNull(); // every cut has means 10 apart
    expect(cluster([...rep(50, 10), ...rep(54, 10)])).toBeNull();
  });

  it('accepts a mean gap of exactly 15 and needs 3+ samples per cluster', () => {
    expect(cluster([...rep(0, 10), ...rep(15, 10)])).toEqual(result(0, 15, 7.5, 20, 10));
    expect(cluster([...rep(10, 2), ...rep(60, 18)])).toBeNull(); // the only cut isolates 2 samples
    // A 2-sample group is merged into the nearer cluster rather than split off.
    expect(cluster([...rep(10, 2), ...rep(60, 9), ...rep(80, 9)])).toEqual(result(50.9, 80, 70, 20, 11));
  });

  it('does not mutate the input', () => {
    const input = Object.freeze([...rep(90, 10), ...rep(10, 10), NaN, 'x', undefined]) as unknown[];
    const copy = [...input];
    expect(cluster(input)).toEqual(result(10, 90, 50, 20, 10));
    expect(input).toEqual(copy);
  });
});
