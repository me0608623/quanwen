import { describe, expect, it } from 'vitest';
import { mailBudget } from './mail-policy';
describe('mail reservations', () => {
  it('holds back reset capacity and blocks invalid counters', () => {
    for (const [day, month] of [
      [90, 100],
      [4, 2900],
      [99, 2999],
    ]) {
      expect(mailBudget(day, month, 'verify')).toEqual({ level: 90, allowed: false });
      expect(mailBudget(day, month, 'reset').allowed).toBe(true);
    }
    for (const [day, month] of [
      [100, 100],
      [0, 3000],
      [NaN, 4],
      [0, 1.2],
      [-1, 0],
      [1, Infinity],
    ]) {
      expect(mailBudget(day, month, 'reset')).toEqual({ level: 100, allowed: false });
    }
    expect(mailBudget(69, 2099, 'verify')).toEqual({ level: 0, allowed: true });
    expect(mailBudget(69, 2100, 'verify')).toEqual({ level: 70, allowed: true });
    expect(mailBudget(89, 2699, 'verify')).toEqual({ level: 70, allowed: true });
    expect(mailBudget(89, 2700, 'verify')).toEqual({ level: 90, allowed: true });
  });
});
