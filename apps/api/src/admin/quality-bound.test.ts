import { describe, expect, it } from "vitest";
import { upperRisk } from "./quality-bound";

describe("upperRisk", () => {
  it("is strictly below .03 only for 0/100", () => {
    expect(upperRisk(0, 50)).toBeGreaterThanOrEqual(0.03);
    expect(upperRisk(1, 100)).toBeGreaterThanOrEqual(0.03);
    expect(upperRisk(0, 100)).toBeLessThan(0.03);
    expect(upperRisk(0, 100)).toBeCloseTo(0.0263427, 6);
    expect(upperRisk(0, 50)).toBeCloseTo(0.0513332, 6);
    expect(upperRisk(1, 100)).toBeCloseTo(0.0435818, 6);
    expect(upperRisk(100, 100)).toBeCloseTo(1, 12);
    expect([1.5, NaN, -1, 101].map((e) => upperRisk(e, 100))).toEqual([null, null, null, null]);
    expect([0, -5, 1.5, Infinity].map((m) => upperRisk(0, m))).toEqual([null, null, null, null]);
  });

  it("drops below 3% zero-error risk between 87 and 88 samples", () => {
    expect(upperRisk(0, 87)).toBeGreaterThan(0.03);
    expect(upperRisk(0, 88)).toBeLessThan(0.03);
  });

  it("is non-decreasing in errors and bounded by [errors/n, 1]", () => {
    for (const n of [10, 100, 500]) {
      let previous = 0;
      for (let errors = 0; errors <= n; errors += 1) {
        const upper = upperRisk(errors, n);
        expect(upper).not.toBeNull();
        if (upper === null) {
          throw new Error(`upperRisk(${errors}, ${n}) returned null`);
        }
        expect(upper).toBeGreaterThanOrEqual(errors / n - 1e-12);
        expect(upper).toBeLessThanOrEqual(1);
        expect(upper).toBeGreaterThanOrEqual(previous);
        previous = upper;
      }
    }
  });
});
