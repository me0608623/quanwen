import { describe, expect, it } from 'vitest';
import { elapsedSeconds, startTimer, timingFlag } from './completion-time';

describe('server survey timer', () => {
  it('binds the start to one survey and one respondent', () => {
    const t = 1700000000000;
    const token = startTimer('a', 'b', t);
    expect(elapsedSeconds('a', 'b', token, t + 120999)).toBe(120);
    expect(elapsedSeconds('a', 'c', token, t)).toBeNull();
    expect(elapsedSeconds('z', 'b', token, t)).toBeNull();
    expect(elapsedSeconds('a', 'b', token.replace(String(t), String(t - 1)), t)).toBeNull();
    expect(elapsedSeconds('a', 'b', token, t - 1)).toBeNull();
  });
  it('uses a strict one-third boundary and adjusts for hidden questions', () => {
    expect(timingFlag(6, 119, 5, 5)).toContain('120 秒');
    expect(timingFlag(6, 120, 5, 5)).toBeNull();
    expect(timingFlag(6, 24, 1, 5)).toBeNull();
    expect(timingFlag(6, 23, 1, 5)).toContain('24 秒');
    expect(timingFlag(6, null, 5, 5)).toContain('無法驗證');
  });
});
