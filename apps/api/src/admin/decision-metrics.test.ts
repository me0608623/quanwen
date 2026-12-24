import { describe, expect, it } from 'vitest';
import { decisionMetrics } from './decision-metrics';

const base = { valid: 100, invalid: 50, falseReject: 2, falsePass: 5, caught: 40, manual: 15 };

describe('decisionMetrics', () => {
  it('returns unrounded ratios for the base counts', () => {
    expect(decisionMetrics(base)).toEqual({
      precision: 40 / 42,
      recall: 40 / 50,
      f1: 80 / 92,
      falsePositive: 2 / 100,
      miss: 5 / 50,
      coverage: 1 - 15 / 150,
    });
  });

  it('returns null for every zero denominator when all counts are zero', () => {
    const zero = { valid: 0, invalid: 0, falseReject: 0, falsePass: 0, caught: 0, manual: 0 };
    expect(decisionMetrics(zero)).toEqual({
      precision: null,
      recall: null,
      f1: null,
      falsePositive: null,
      miss: null,
      coverage: null,
    });
  });

  it('reports zero coverage when everything is manual', () => {
    const allManual = { valid: 3, invalid: 2, falseReject: 0, falsePass: 0, caught: 0, manual: 5 };
    expect(decisionMetrics(allManual)).toEqual({
      precision: null,
      recall: 0,
      f1: 0,
      falsePositive: 0,
      miss: 0,
      coverage: 0,
    });
  });

  it('counts invalid abstentions against recall without counting them as passes', () => {
    const m = decisionMetrics({ valid: 10, invalid: 10, falseReject: 0, falsePass: 0, caught: 5, manual: 5 });
    expect(m.recall).toBe(5 / 10);
    expect(m.miss).toBe(0);
  });

  it('throws RangeError for impossible counts', () => {
    expect(() => decisionMetrics({ ...base, caught: 46 })).toThrow(RangeError);
    expect(() => decisionMetrics({ ...base, manual: 4 })).toThrow(RangeError);
    expect(() => decisionMetrics({ ...base, manual: 104 })).toThrow(RangeError);
    expect(() => decisionMetrics({ ...base, falseReject: 101 })).toThrow(RangeError);
  });

  it('throws RangeError for negative or non-safe-integer counts', () => {
    expect(() => decisionMetrics({ ...base, valid: -1 })).toThrow(RangeError);
    expect(() => decisionMetrics({ ...base, caught: 1.5 })).toThrow(RangeError);
    expect(() => decisionMetrics({ ...base, invalid: 2 ** 53 })).toThrow(RangeError);
    expect(() => decisionMetrics({ ...base, manual: NaN })).toThrow(RangeError);
  });

  it("matches independently computed ratios across a small exhaustive matrix", () => {
    const splits = (n: number): Array<[number, number, number]> => {
      const out: Array<[number, number, number]> = [];
      for (let passed = 0; passed <= n; passed += 1) {
        for (let rejected = 0; rejected + passed <= n; rejected += 1) {
          out.push([passed, rejected, n - passed - rejected]);
        }
      }
      return out;
    };
    const expectRatio = (actual: number | null, numerator: number, denominator: number): void => {
      if (denominator === 0) {
        expect(actual).toBeNull();
      } else {
        expect(actual).toBeCloseTo(numerator / denominator);
      }
    };
    for (let valid = 0; valid <= 3; valid += 1) {
      for (let invalid = 0; invalid <= 3; invalid += 1) {
        for (const [validPassed, validRejected, validManual] of splits(valid)) {
          for (const [invalidPassed, invalidRejected, invalidManual] of splits(invalid)) {
            const falseReject = validRejected;
            const falsePass = invalidPassed;
            const caught = invalidRejected;
            const manual = validManual + invalidManual;
            const total = valid + invalid;
            const decided = validPassed + validRejected + invalidPassed + invalidRejected;
            const metrics = decisionMetrics({ valid, invalid, falseReject, falsePass, caught, manual });
            expectRatio(metrics.coverage, decided, total);
            expectRatio(metrics.precision, caught, falseReject + caught);
            expectRatio(metrics.recall, caught, invalid);
            expectRatio(metrics.miss, falsePass, invalid);
          }
        }
      }
    }
  });
});
