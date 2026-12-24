import { describe, expect, it } from "vitest";
import { holm, pairedInference } from "./paired";

describe("pairedInference", () => {
  it("computes paired t with df, p and CI", () => {
    const res = pairedInference(5, 0.3, 2, Math.sqrt(2.5), true);
    expect(res.paired).not.toBeNull();
    const p = res.paired!;
    expect(p.df).toBe(4);
    expect(p.difference).toBe(2);
    expect(p.t).toBeCloseTo(2.828427, 5);
    expect(p.p).toBeCloseTo(0.04742066, 7);
    expect(p.dz).toBeCloseTo(2 / Math.sqrt(2.5), 10);
    expect(p.ci[0]).toBeCloseTo(0.0367568, 6);
    expect(p.ci[1]).toBeCloseTo(3.9632432, 6);
  });

  it("Fisher CI for r=0, n=10", () => {
    const res = pairedInference(10, 0, null, null, false);
    expect(res.paired).toBeNull();
    expect(res.pearsonCI![0]).toBeCloseTo(-0.6296263, 6);
    expect(res.pearsonCI![1]).toBeCloseTo(0.6296263, 6);
  });

  it("no pearson CI for |r|>=1 or n<4", () => {
    expect(pairedInference(3, 0.5, null, null, false).pearsonCI).toBeNull();
    expect(pairedInference(10, 1, null, null, false).pearsonCI).toBeNull();
    expect(pairedInference(10, null, null, null, false).pearsonCI).toBeNull();
  });

  it("requires comparable and sd>0", () => {
    expect(pairedInference(5, 0, 2, 1, false).paired).toBeNull();
    expect(pairedInference(5, 0, 2, 0, true).paired).toBeNull();
    expect(pairedInference(1, 0, 2, 1, true).paired).toBeNull();
    expect(pairedInference(5, 0, null, 1, true).paired).toBeNull();
  });

  it("detects constant and scaled samples", () => {
    const c = pairedInference(4, 0, 0, 1, true).paired!;
    expect(c.t).toBe(0);
    expect(c.p).toBe(1);
    const a = pairedInference(6, 0, 10, 5, true).paired!;
    const b = pairedInference(6, 0, 100, 50, true).paired!;
    expect(a.t).toBeCloseTo(b.t, 10);
    expect(a.p).toBeCloseTo(b.p, 10);
    expect(a.dz).toBeCloseTo(b.dz, 10);
    expect(a.ci[0] * 10).toBeCloseTo(b.ci[0], 6);
  });

  it("rejects invalid n", () => {
    expect(() => pairedInference(0, 0, 1, 1, true)).toThrow(RangeError);
    expect(() => pairedInference(2.5, 0, 1, 1, true)).toThrow(RangeError);
    expect(() => pairedInference(Infinity, 0, 1, 1, true)).toThrow(RangeError);
  });
});

describe("holm", () => {
  it("adjusts step-down monotonic", () => {
    expect(holm([0.04, 0.01, 0.03])).toEqual([
      expect.closeTo(0.06, 12),
      expect.closeTo(0.03, 12),
      expect.closeTo(0.06, 12),
    ]);
  });

  it("handles ties", () => {
    expect(holm([0.02, 0.02, 0.02])).toEqual([
      expect.closeTo(0.06, 12),
      expect.closeTo(0.06, 12),
      expect.closeTo(0.06, 12),
    ]);
  });

  it("caps at 1 and keeps order", () => {
    const out = holm([0.9, 0.5]);
    expect(out[0]).toBe(1);
    expect(out[1]).toBe(1);
  });

  it("throws on invalid input", () => {
    expect(() => holm([])).toThrow(RangeError);
    expect(() => holm([0.5, -0.1])).toThrow(RangeError);
    expect(() => holm([0.5, 1.1])).toThrow(RangeError);
    expect(() => holm([NaN])).toThrow(RangeError);
  });
});
