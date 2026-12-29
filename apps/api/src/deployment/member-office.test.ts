import { it, expect } from 'vitest';
import { validStep } from './member-office';
it('checks standard six-digit TOTP and rejects stale or malformed values', () => {
  const seed = Buffer.from('12345678901234567890');
  expect(validStep(seed, '287082', 59000)).toBe(1);
  expect(validStep(seed, '287082', 90000)).toBeNull();
  expect(validStep(seed, '081804', 1111111109000)).toBe(37037036);
  for (const otp of [287082, ' 287082', '287082\n', '٢٨٧٠٨٢', undefined])
    expect(validStep(seed, otp, 59000)).toBeNull();
});
