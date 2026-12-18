import { expect, it } from 'vitest';
import { qualityDistributionFor } from './quality-distribution';

it('counts pending reviews and rejected overrides once and excludes missing scores from the mean', () => {
  expect(qualityDistributionFor([
    { status: 'rejected', qualityScore: 21 },
    { status: 'rejected', qualityScore: 17 },
    { status: 'pending_review', qualityScore: 72 },
    { status: 'submitted', qualityScore: null },
  ])).toEqual({ total: 4, passed: 0, suspicious: 1, rejected: 2, unaudited: 1, avgScore: 37 });
  expect(qualityDistributionFor([
    { status: 'rejected', qualityScore: 88 },
    { status: 'pending_review', qualityScore: 41 },
    { status: 'rewarded', qualityScore: 90 },
  ])).toMatchObject({ total: 3, passed: 1, rejected: 1, suspicious: 1, unaudited: 0 });
  expect(qualityDistributionFor([]).avgScore).toBeNull();
});
