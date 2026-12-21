import { test, expect } from 'vitest';
import { ratio } from './calibration';
test('無分母不回報零誤判率', () => {
  expect(ratio(0, 0)).toBe('樣本不足');
  expect(ratio(0, 10)).toBe('0.0%（0/10）');
  expect(ratio(1, 6)).toBe('16.7%（1/6）');
});
