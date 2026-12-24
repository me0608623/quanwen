import { describe, expect, it } from 'vitest';
import { uncertainty } from './caution';

type X = Parameters<typeof uncertainty>[0];
const B = [false, true] as const;
const x = (o: Partial<X> = {}): X => ({ decision: 'passed', confirmed: false, failedCheck: false, reverseConflict: false, patterned: false, textRisk: null, ...o });

describe('uncertainty', () => {
  for (const confirmed of B) for (const failedCheck of B) for (const reverseConflict of B) for (const patterned of B) {
    const f = { confirmed, failedCheck, reverseConflict, patterned };
    it(`rejected ${confirmed}/${failedCheck}/${reverseConflict}/${patterned}`, () => {
      const out = uncertainty(x({ ...f, decision: 'rejected' }));
      if (confirmed || (failedCheck && (reverseConflict || patterned))) expect(out).toBeNull();
      else expect(out).toMatch(/請人工確認$/);
    });
    it(`suspicious ${confirmed}/${failedCheck}/${reverseConflict}/${patterned}`, () => {
      expect(uncertainty(x({ ...f, decision: 'suspicious' }))).toBeNull();
    });
  }
  it('passed: admitted risk wins, conflicting patterns flagged, benign stays null', () => {
    expect(uncertainty(x({ textRisk: '自述風險', reverseConflict: true, patterned: true }))).toBe('自述風險');
    expect(uncertainty(x({ reverseConflict: true, patterned: true }))).toBe('多項作答訊號不一致，請人工確認');
    for (const failedCheck of B) for (const reverseConflict of B) for (const patterned of B)
      if (!(reverseConflict && patterned)) expect(uncertainty(x({ failedCheck, reverseConflict, patterned }))).toBeNull();
  });
  it('rejected: speed only, single slip, no corroboration', () => {
    expect(uncertainty(x({ decision: 'rejected' }))).toBe('僅有速度或短答訊號，請人工確認');
    expect(uncertainty(x({ decision: 'rejected', failedCheck: true }))).toBe('單一檢核失誤，請人工確認');
    expect(uncertainty(x({ decision: 'rejected', reverseConflict: true }))).toBe('缺少獨立佐證，請人工確認');
    expect(uncertainty(x({ decision: 'rejected', failedCheck: true, patterned: true }))).toBeNull();
  });
});
