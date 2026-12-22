import { expect, it } from 'vitest';
import { analyzeFactors, planPower, twoGroupPower } from './research-math';

it('matches R two-sided strict power and selects the smallest adequate integer', () => {
  expect(planPower(30, 0.5, 0.8)).toEqual({ minimum: 64, power: expect.closeTo(0.4778965, 6) });
  expect(twoGroupPower(63, 0.5)).toBeLessThan(0.8);
  expect(twoGroupPower(64, 0.5)).toBeGreaterThan(0.8);
  expect(twoGroupPower(100000, 0.05)).toBeGreaterThan(0.99);
});
it('checks the R and SciPy reference including rotated factors and the very small upper tail', () => {
  const data = Array.from({ length: 120 }, (_, i) =>
    Array.from(
      { length: 6 },
      (_, j) => (j < 3 ? Math.sin(i * 0.27) : Math.cos(i * 0.67)) + 0.7 * Math.sin(i * (j + 1) * 1.31 + j),
    ),
  );
  const f = analyzeFactors(data, 6);
  expect(f.kmo).toBeCloseTo(0.7447486, 7);
  expect(f.bartlett?.df).toBe(15);
  expect(f.bartlett?.chi2).toBeCloseTo(373.9413823, 6);
  expect(f.bartlett!.p / 2.0386228e-70).toBeCloseTo(1, 6);
  expect(f.loadings).toHaveLength(6);
  expect(f.loadings![0][0]).toBeCloseTo(0.808195, 4);
  expect(f.communalities![5]).toBeCloseTo(0.674802, 4);
  expect(f.explained).toHaveLength(2);
});
it('does not display fabricated factors for incomplete, constant, collinear or unrelated items', () => {
  const rows = Array.from({ length: 40 }, (_, i) => [i, 1, i]);
  for (const data of [
    rows.slice(0, 2),
    rows,
    rows.map((r) => [r[0], Math.cos(r[0]), r[0]]),
    rows.map((_, i) => [Math.sin(i), Math.cos(i), Math.sin(2 * i)]),
  ]) {
    const result = analyzeFactors(data, 3);
    expect(result.loadings).toBeUndefined();
    expect(result.warning).toBeTruthy();
  }
});
