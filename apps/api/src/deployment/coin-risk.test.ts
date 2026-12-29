import { describe, expect, it } from 'vitest';
import { grantBalanced, riskSignals } from './coin-risk';

type RiskInput = Parameters<typeof riskSignals>[0];

const quiet: RiskInput = { deviceAccounts: 0, outbound: 0, inbound: 0, dailyEarned: 0 };
const input = (overrides: Partial<RiskInput>): RiskInput => ({ ...quiet, ...overrides });

const invalid = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1,
  -300,
  2.5,
  300.5,
  Number.MAX_SAFE_INTEGER + 1,
  undefined,
  '3',
] as unknown as number[];

describe('riskSignals', () => {
  it('returns no flags when every field is below its threshold', () => {
    expect(riskSignals(quiet)).toEqual([]);
    expect(riskSignals(input({ deviceAccounts: 2, outbound: 2, inbound: 2, dailyEarned: 299 }))).toEqual([]);
  });

  it('flags shared when deviceAccounts reaches 3', () => {
    expect(riskSignals(input({ deviceAccounts: 3 }))).toEqual(['shared']);
    expect(riskSignals(input({ deviceAccounts: Number.MAX_SAFE_INTEGER }))).toEqual(['shared']);
  });

  it('flags reciprocal only when both outbound and inbound reach 3', () => {
    expect(riskSignals(input({ outbound: 3, inbound: 3 }))).toEqual(['reciprocal']);
    expect(riskSignals(input({ outbound: 2, inbound: 3 }))).toEqual([]);
    expect(riskSignals(input({ outbound: 3, inbound: 2 }))).toEqual([]);
  });

  it('flags velocity when dailyEarned reaches 300', () => {
    expect(riskSignals(input({ dailyEarned: 300 }))).toEqual(['velocity']);
    expect(riskSignals(input({ dailyEarned: 301 }))).toEqual(['velocity']);
  });

  it('keeps a fixed order when several signals fire at once', () => {
    expect(riskSignals(input({ deviceAccounts: 3, outbound: 3, inbound: 3, dailyEarned: 300 }))).toEqual([
      'shared',
      'reciprocal',
      'velocity',
    ]);
    expect(riskSignals(input({ deviceAccounts: 3, dailyEarned: 300 }))).toEqual(['shared', 'velocity']);
    expect(riskSignals(input({ outbound: 3, inbound: 3, dailyEarned: 300 }))).toEqual([
      'reciprocal',
      'velocity',
    ]);
    expect(riskSignals(input({ deviceAccounts: 3, outbound: 3, inbound: 3 }))).toEqual([
      'shared',
      'reciprocal',
    ]);
  });

  it('ignores invalid values', () => {
    for (const bad of invalid) {
      expect(
        riskSignals({ deviceAccounts: bad, outbound: bad, inbound: bad, dailyEarned: bad }),
        String(bad),
      ).toEqual([]);
    }
  });

  it('ignores an invalid field individually without suppressing other signals', () => {
    expect(
      riskSignals({ deviceAccounts: Number.NaN, outbound: 3, inbound: Number.NaN, dailyEarned: 300 }),
    ).toEqual(['velocity']);
    expect(
      riskSignals({ deviceAccounts: -7, outbound: Number.POSITIVE_INFINITY, inbound: 3, dailyEarned: 300.5 }),
    ).toEqual([]);
    expect(
      riskSignals({
        deviceAccounts: 3,
        outbound: Number.NaN,
        inbound: 9,
        dailyEarned: '300' as unknown as number,
      }),
    ).toEqual(['shared']);
  });

  it('is pure: never mutates its input and returns a fresh array each call', () => {
    const value = input({ deviceAccounts: 3, outbound: 3, inbound: 3, dailyEarned: 300 });
    const snapshot = { ...value };
    const first = riskSignals(value);
    expect(first).toEqual(['shared', 'reciprocal', 'velocity']);
    expect(value).toEqual(snapshot);
    expect(riskSignals(value)).not.toBe(first);
    first.push('tampered');
    expect(riskSignals(value)).toEqual(['shared', 'reciprocal', 'velocity']);
  });
});

describe('grantBalanced', () => {
  it('accepts an exact credit/debit mirror with exactly two entries', () => {
    expect(grantBalanced(1, 1, -1, 2)).toBe(true);
    expect(grantBalanced(50, 50, -50, 2)).toBe(true);
    expect(grantBalanced(100, 100, -100, 2)).toBe(true);
  });

  it('rejects amounts outside the inclusive 1..100 safe integer range', () => {
    for (const amount of [
      0,
      -0,
      -1,
      101,
      100.5,
      2.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER,
    ]) {
      expect(grantBalanced(amount, amount, -amount, 2), String(amount)).toBe(false);
    }
  });

  it('rejects credit or debit that does not mirror the amount', () => {
    expect(grantBalanced(10, 9, -10, 2)).toBe(false);
    expect(grantBalanced(10, 11, -10, 2)).toBe(false);
    expect(grantBalanced(10, 10, -9, 2)).toBe(false);
    expect(grantBalanced(10, 10, -11, 2)).toBe(false);
    expect(grantBalanced(10, -10, 10, 2)).toBe(false);
    expect(grantBalanced(10, 10, 10, 2)).toBe(false);
    expect(grantBalanced(10, 12, -12, 2)).toBe(false);
    expect(grantBalanced(10, Number.NaN, -10, 2)).toBe(false);
    expect(grantBalanced(10, 10, Number.NaN, 2)).toBe(false);
    expect(grantBalanced(10, '10' as unknown as number, -10, 2)).toBe(false);
  });

  it('rejects any entry count other than exactly two', () => {
    for (const entries of [0, 1, 3, 2.5, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(grantBalanced(10, 10, -10, entries), String(entries)).toBe(false);
    }
    expect(grantBalanced(10, 10, -10, '2' as unknown as number)).toBe(false);
  });
});
