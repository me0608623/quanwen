import { describe, expect, it } from 'vitest';
import { responsePace, weakItems } from './response-pace';

describe('responsePace', () => {
  it('excludes today, includes preceding week zeros', () => {
    const trend = [5, 0, 0, 0, 0, 0, 0, 2, 100].map((count) => ({ count }));
    expect(responsePace(trend, 30, 0)).toEqual({
      remaining: 30,
      week: 2,
      days: null,
    });
  });

  it('computes pace over last 7 complete days', () => {
    const trend = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((count) => ({ count }));
    expect(responsePace(trend, 30, 5)).toEqual({
      remaining: 25,
      week: 35,
      days: 5,
    });
  });

  it('rejects short trend and invalid inputs', () => {
    expect(responsePace([{ count: 1 }], 10, 0)).toBeNull();
    expect(
      responsePace(
        Array.from({ length: 8 }, () => ({ count: 1.5 })),
        10,
        0,
      ),
    ).toBeNull();
    expect(
      responsePace(Array.from({ length: 8 }, () => ({ count: 1 })), 0, 0),
    ).toBeNull();
  });

  it('returns zero days when target reached', () => {
    const trend = Array.from({ length: 8 }, () => ({ count: 1 }));
    expect(responsePace(trend, 5, 6)).toEqual({ remaining: 0, week: 7, days: 0 });
  });
});

describe('weakItems', () => {
  const items = [
    { eligibleCount: 50, totalAnswers: 20, blankCount: 25 },
    { eligibleCount: 50, totalAnswers: 40, blankCount: 5 },
    { eligibleCount: 40, totalAnswers: 10, blankCount: 20 },
    { eligibleCount: 50, totalAnswers: 0, blankCount: 40, excludeFromInsights: true },
    { eligibleCount: 9, totalAnswers: 0, blankCount: 9 },
    { eligibleCount: 100, totalAnswers: 30, blankCount: 30 },
  ];

  it('ranks by blank ratio with eligible denominator and original index', () => {
    expect(weakItems(items)).toEqual([
      { index: 0, blank: 25, eligible: 50 },
      { index: 2, blank: 20, eligible: 40 },
      { index: 5, blank: 30, eligible: 100 },
    ]);
  });

  it('ignores invalid or missing counts without mutation', () => {
    const copy = JSON.parse(JSON.stringify(items));
    expect(weakItems([{ totalAnswers: 5 }])).toEqual([]);
    expect(weakItems([{ eligibleCount: 20, totalAnswers: 5, blankCount: 2 }])).toEqual([]);
    expect(weakItems(copy)).toHaveLength(3);
    expect(copy).toEqual(items);
  });
});
