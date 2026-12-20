import { expect, it, vi } from 'vitest';
import { rewardReviewId } from './reward-review';

it('uses separate random references per survey and rotates after seven days', () => {
  const id = rewardReviewId('a', 10);
  expect(id).toBeTruthy();
  expect(rewardReviewId('a', 500)).toBe(id);
  expect(rewardReviewId('b', 500)).not.toBe(id);
  expect(rewardReviewId('a', 10 + 7 * 86400000)).not.toBe(id);
});

it('keeps submission available if the browser disallows storage', () => {
  const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  try { expect(rewardReviewId('x')).toBeUndefined(); }
  finally { blocked.mockRestore(); }
});
