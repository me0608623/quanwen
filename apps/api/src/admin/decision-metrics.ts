export interface DecisionCounts {
  valid: number;
  invalid: number;
  falseReject: number;
  falsePass: number;
  caught: number;
  manual: number;
}

export interface DecisionRatios {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  falsePositive: number | null;
  miss: number | null;
  coverage: number | null;
}

export function decisionMetrics(s: DecisionCounts): DecisionRatios {
  const counts = [s.valid, s.invalid, s.falseReject, s.falsePass, s.caught, s.manual];
  if (counts.some((n) => !Number.isSafeInteger(n) || n < 0)) {
    throw new RangeError('decisionMetrics: counts must be non-negative safe integers');
  }
  const { valid, invalid, falseReject, falsePass, caught, manual } = s;
  if (caught + falsePass > invalid) {
    throw new RangeError('decisionMetrics: caught + falsePass must not exceed invalid');
  }
  if (falseReject > valid) {
    throw new RangeError('decisionMetrics: falseReject must not exceed valid');
  }
  const abstainedInvalid = invalid - caught - falsePass;
  if (manual < abstainedInvalid || manual > abstainedInvalid + (valid - falseReject)) {
    throw new RangeError('decisionMetrics: manual must include remaining invalid plus at most valid - falseReject');
  }
  const ratio = (n: number, d: number): number | null => (d === 0 ? null : n / d);
  return {
    precision: ratio(caught, caught + falseReject),
    recall: ratio(caught, invalid),
    f1: ratio(2 * caught, invalid + caught + falseReject),
    falsePositive: ratio(falseReject, valid),
    miss: ratio(falsePass, invalid),
    coverage: valid + invalid === 0 ? null : 1 - manual / (valid + invalid),
  };
}
