import { describe, expect, it } from 'vitest';
import { taskFit } from './fit';

const base = {
  rewardPoints: 10,
  rewardMode: 'fixed',
  estimatedMinutes: 2,
  externalUrl: null,
  isBrandSurvey: false,
  couponTitle: null,
  publishedAt: new Date(0),
  targetCount: 10,
  completedCount: 2,
};
const now = 8 * 86400000;

describe('taskFit', () => {
  it('grants both bonuses', () => {
    expect(taskFit({ ...base, rewardPoints: 20 }, now)).toEqual({
      bonus: 5,
      reasons: ['每分鐘預估問幣較高', '仍需要更多回覆'],
    });
  });
  it('excludes lottery and bad minutes', () => {
    expect(taskFit({ ...base, rewardMode: 'lottery', rewardPoints: 999, estimatedMinutes: 60, targetCount: 1, completedCount: 1 }, now)).toEqual({ bonus: 0, reasons: [] });
    expect(taskFit({ ...base, estimatedMinutes: 0 }, now)).toEqual({ bonus: 2, reasons: ['仍需要更多回覆'] });
    expect(taskFit({ ...base, estimatedMinutes: null }, now)).toEqual({ bonus: 2, reasons: ['仍需要更多回覆'] });
  });
  it('excludes full and external tasks', () => {
    expect(taskFit({ ...base, completedCount: 10 }, now)).toEqual({ bonus: 0, reasons: [] });
    expect(taskFit({ ...base, externalUrl: 'https://x.test' }, now)).toEqual({ bonus: 0, reasons: [] });
  });
});

it('never ranks an unconfirmed or lottery award as fixed compensation', () => {
  for (const rewardMode of ['lottery', undefined, 'unknown', null]) {
    expect(taskFit({ ...base, publishedAt:null, rewardMode }, now).bonus).toBe(0);
  }
  expect(taskFit({ ...base, publishedAt: null, rewardPoints: 9, estimatedMinutes: 2 }, now).bonus).toBe(0);
});
