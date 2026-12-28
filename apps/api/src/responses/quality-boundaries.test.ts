import { describe, expect, it } from 'vitest';
import { meetsQualityMinimum, qualityDistributionFor } from './quality-distribution';

describe('quality boundaries', () => {
  it('buckets only valid integer scores within [0,100]', () => {
    const rows = [0, 49, 50, 79, 80, 100, NaN, 101, -1, 0.5, null]
      .map(qualityScore => ({ status: 'submitted', qualityScore }));
    expect(qualityDistributionFor(rows)).toEqual({
      total: 11, rejected: 2, suspicious: 2, passed: 2, unaudited: 5, avgScore: 60,
    });
  });

  it('keeps rejected status even without a valid score', () => {
    const rows = [{ status: 'rejected', qualityScore: NaN }, { status: 'rejected', qualityScore: null }];
    expect(qualityDistributionFor(rows)).toMatchObject({ rejected: 2, unaudited: 0, avgScore: null });
  });

  it('gates clean export on valid score and finite in-range minimum', () => {
    expect(meetsQualityMinimum(0, 0)).toBe(true);
    expect(meetsQualityMinimum(80, 79.5)).toBe(true);
    for (const bad of [NaN, 101, -1, 0.5, null]) expect(meetsQualityMinimum(bad, 0)).toBe(false);
    for (const min of [NaN, Infinity, -Infinity, -1, 101]) expect(meetsQualityMinimum(100, min)).toBe(false);
  });
});
