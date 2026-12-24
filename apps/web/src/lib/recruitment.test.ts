import { describe, expect, it } from 'vitest';
import { gaps, incentive } from './recruitment';

describe('gaps 缺口分配', () => {
  it('平手時由前面的組別取得餘數', () => {
    expect(gaps([0, 0], [50, 50], 1)).toEqual({ goals: [1, 0], missing: [1, 0], extra: 0 });
  });
  it('超額組別不抵銷其他組的缺額', () => {
    expect(gaps([5, 0], [40, 60], 5)).toEqual({ goals: [2, 3], missing: [0, 3], extra: 3 });
  });
  it('餘數不均時採最大餘數法', () => {
    expect(gaps([0, 0, 0], [50, 30, 20], 7)?.goals).toEqual([4, 2, 1]);
  });
  it('拒絕缺值、無效樣本與配額', () => {
    expect(gaps([2], [100], 1)).toBeNull();
    expect(gaps([-1, 0], [50, 50], 1)).toBeNull();
    expect(gaps([2, 3], [50, 49], 4)).toBeNull();
    expect(gaps([2, 3], [50, 50], NaN)).toBeNull();
    expect(gaps([2, 3], [50, 50], -2)).toBeNull();
  });
  it('不會改動輸入的組別陣列', () => {
    const counts = [2, 3],
      shares = [40, 60];
    gaps(counts, shares, 4);
    expect([counts, shares]).toEqual([
      [2, 3],
      [40, 60],
    ]);
  });
});
describe('incentive 激勵預算', () => {
  it('以每分鐘五問幣試算剩餘份數', () => {
    expect(incentive(3, 12)).toEqual({ points: 15, budget: 180 });
    expect(incentive(3, -1)).toBeNull();
    expect(incentive(0.5, 10)).toBeNull();
    expect(incentive(61, 5)).toBeNull();
  });
});
