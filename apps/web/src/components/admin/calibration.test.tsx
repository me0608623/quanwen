import { test, expect } from 'vitest';
import { decisionAccuracy, ratio } from './calibration';
test('無分母不回報零誤判率', () => {
  expect(ratio(0, 0)).toBe('樣本不足');
  expect(ratio(0, 10)).toBe('0.0%（0/10）');
  expect(ratio(1, 6)).toBe('16.7%（1/6）');
});

test('準確率排除轉人工的樣本，沒有自動判定時不報百分比', () => {
  const sample = { valid: 10, invalid: 10, manual: 5, falseReject: 2, falsePass: 1, caught: 7 };
  expect(decisionAccuracy(sample)).toBe('80.0%（12/15）');
  expect(decisionAccuracy({ ...sample, manual: 20, falseReject: 0, falsePass: 0 })).toBe('樣本不足');
});
