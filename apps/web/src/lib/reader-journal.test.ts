import { describe, it, expect } from 'vitest';
import { achievement, credited } from './reader-journal';
describe('member journal', () => {
  it('counts only successful credits, with no unverified historical balances', () => {
    expect(
      [
        { creditedPoints: null },
        { creditedPoints: 7, rewardStatus: 'held' },
        { creditedPoints: -1 },
        { creditedPoints: 10, rewardStatus: 'paid' },
        { creditedPoints: 5 },
      ].map(credited),
    ).toEqual([0, 0, 0, 10, 5]);
  });
  it('updates at each milestone and ends at 100', () => {
    expect(achievement(0).title).toBe('好奇旅人');
    for (const n of [1, 5, 10, 30, 100]) {
      expect(achievement(n - 1).next).toEqual([n, achievement(n).title]);
    }
    expect(achievement(101)).toEqual({ title: '百卷大師', next: null });
  });
});
