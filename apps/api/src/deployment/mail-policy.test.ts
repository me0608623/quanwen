import { describe, expect, it } from 'vitest';
import { retryDelay } from './mail-policy';

describe('retryDelay', () => {
  it('delays 15/60/180 seconds for attempts 1/2/3 on retryable statuses', () => {
    for (const status of [0, 408, 429, 500, 503, 599]) {
      expect(retryDelay(1, status)).toBe(15);
      expect(retryDelay(2, status)).toBe(60);
      expect(retryDelay(3, status)).toBe(180);
    }
  });

  it('returns null for attempts outside 1..3 or non-integer attempts', () => {
    for (const attempt of [-1, 0, 4, 5, 1.5, NaN, Infinity]) {
      expect(retryDelay(attempt, 500)).toBeNull();
      expect(retryDelay(attempt, 429, '30')).toBeNull();
    }
  });

  it('returns null for non-retryable or non-integer statuses', () => {
    for (const status of [-1, 1, 200, 400, 407, 409, 428, 430, 499, 600, 601, 500.5, NaN, Infinity]) {
      expect(retryDelay(1, status)).toBeNull();
    }
  });

  it('treats a valid 429 hint as a lower bound', () => {
    expect(retryDelay(1, 429, undefined)).toBe(15);
    expect(retryDelay(1, 429, '0')).toBe(15);
    expect(retryDelay(1, 429, '15')).toBe(15);
    expect(retryDelay(1, 429, '16')).toBe(16);
    expect(retryDelay(2, 429, '30')).toBe(60);
    expect(retryDelay(2, 429, '060')).toBe(60);
    expect(retryDelay(3, 429, '179')).toBe(180);
    expect(retryDelay(3, 429, '181')).toBe(181);
    expect(retryDelay(3, 429, '600')).toBe(600);
  });

  it('returns null for an invalid 429 hint', () => {
    const hints = [
      '601',
      '900',
      '99999999999999999999',
      '',
      ' 5',
      '5 ',
      '5\n',
      '-5',
      '+5',
      '5.5',
      '1e2',
      '0x10',
      '1_000',
      '5s',
      'abc',
      '١٢',
    ];
    for (const hint of hints) {
      expect(retryDelay(1, 429, hint)).toBeNull();
      expect(retryDelay(3, 429, hint)).toBeNull();
    }
  });

  it('ignores the hint for statuses other than 429', () => {
    expect(retryDelay(1, 503, '999')).toBe(15);
    expect(retryDelay(2, 0, 'abc')).toBe(60);
    expect(retryDelay(3, 408, '')).toBe(180);
  });
});
