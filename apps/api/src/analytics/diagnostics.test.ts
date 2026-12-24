import { describe, expect, it } from 'vitest';
import { multipleLinearRegression } from './stats-math';

const must = <T>(value: T | null): T => {
  if (value === null) throw new Error('expected a fit');
  return value;
};

describe('multipleLinearRegression', () => {
  it('balanced factorial: VIF=1, symmetric 95% CI, intercept VIF null', () => {
    const xRows: number[][] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (let r = 0; r < 2; r++) xRows.push([a, b]);
    const res = must(multipleLinearRegression(xRows, xRows.map(([a, b], i) => 3 + 2 * a - b + (i % 2 ? 0.5 : -0.5))));
    expect(res.coefficients[0].vif).toBeNull();
    for (const c of res.coefficients.slice(1)) {
      expect(c.vif).toBeCloseTo(1, 6);
      const ci = must(c.ci95);
      expect(ci[0]).toBeLessThan(ci[1]);
      expect((ci[0] + ci[1]) / 2).toBeCloseTo(c.coefficient, 5);
    }
  });
  it('collinear singular design → null; exact fit → null SE and CI', () => {
    expect(multipleLinearRegression([[1, 2], [2, 4], [3, 6], [4, 8]], [1, 2, 3, 5])).toBeNull();
    const exact = must(multipleLinearRegression([[0], [1], [2], [3], [4]], [2, 5, 8, 11, 14]));
    expect(exact.rSquared).toBe(1);
    for (const c of exact.coefficients) expect([c.standardError, c.ci95]).toEqual([null, null]);
  });
});
