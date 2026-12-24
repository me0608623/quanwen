import { describe, expect, it } from "vitest";
import { latencyBudget, retryDelay } from "./latency-budget";

describe("latencyBudget", () => {
  it("computes median, worst, targetMet and pass with exact thresholds", () => {
    expect(latencyBudget([400, 499, 1100])).toEqual({
      median: 499, worst: 1100, targetMet: true, pass: true,
    });
    expect(latencyBudget([500, 500, 1200])).toMatchObject({ targetMet: false, pass: true });
    expect(latencyBudget([750, 750, 1200]).pass).toBe(true);
    expect(latencyBudget([751, 750, 1200]).pass).toBe(false);
    expect(latencyBudget([400, 400, 1201]).pass).toBe(false);
  });
  it("throws RangeError on invalid samples and never mutates input", () => {
    const input = [300, 200, 100];
    latencyBudget(input);
    expect(input).toEqual([300, 200, 100]);
    for (const bad of [[1, 2], [1, 2, 3, 4], [0, 1, 2], [-1, 1, 2], [1, 2, Infinity], [1, 2, NaN]]) {
      expect(() => latencyBudget(bad)).toThrow(RangeError);
    }
  });
});
describe("retryDelay", () => {
  it("adds clamped jitter to 60/180 and returns null when exhausted", () => {
    expect([retryDelay(1, 0), retryDelay(1, 1), retryDelay(1, 0.5)]).toEqual([60, 75, 67]);
    expect([retryDelay(2, 0), retryDelay(2, 2), retryDelay(2, NaN)]).toEqual([180, 195, 180]);
    expect([retryDelay(0, 0.5), retryDelay(3, 0.5), retryDelay(-1, 0.5)]).toEqual([null, null, null]);
  });
});
