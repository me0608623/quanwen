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
});
