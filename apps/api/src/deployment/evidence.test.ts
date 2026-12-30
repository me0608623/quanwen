import { describe, expect, it } from 'vitest';
import { evidence, interval } from './evidence';
describe('completed decisions', () => {
  it('keeps pending and missing times out of the relevant denominators', () => {
    const rows = [1, 3, 5, 7, 9, null, -2].map((seconds) => ({ status: 'submitted', seconds }));
    expect(
      evidence([
        ...rows,
        { status: 'rewarded', seconds: 0 },
        { status: 'rejected', seconds: 45 },
        { status: 'pending_review', seconds: 1000 },
      ]),
    ).toEqual({ accepted: 8, decided: 9, range: [56.5, 98], timed: 5, quartiles: [3, 5, 7] });
    expect(evidence(rows.slice(1)).quartiles).toBeNull();
  });
  it('bounds both tails, rejects invalid counts', () => {
    expect(interval(0, 10)).toEqual([0, 27.8]);
    expect(interval(10, 10)).toEqual([72.2, 100]);
    expect(interval(1, 2)).toEqual([9.5, 90.5]);
    for (const k of [0, -1, 1.2, NaN]) expect(interval(1, k)).toBeNull();
  });
});
