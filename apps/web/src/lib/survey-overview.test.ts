import { describe, expect, it } from 'vitest';
import { goalPercent, surveyOverview } from './survey-overview';

const row = (status: string, targetCount: number, completedCount: number, type?: string) => ({
  status, targetCount, completedCount, type,
});

describe('surveyOverview', () => {
  it('counts statuses and totals all completions while drafts skip progress', () => {
    const rows = [row('draft', 10, 0), row('closed', 10, 15), row('published', 10, 3)];
    expect(surveyOverview(rows)).toEqual({ published: 1, drafts: 1, total: 18, progress: 65 });
  });

  it('includes paused rows and caps completion at target', () => {
    const rows = [row('paused', 10, 15), row('published', 30, 10)];
    expect(surveyOverview(rows)).toEqual({ published: 1, drafts: 0, total: 25, progress: 50 });
  });

  it('excludes mutual rows from progress only', () => {
    const rows = [row('published', 10, 5), row('published', 100, 72, 'mutual')];
    expect(surveyOverview(rows)).toEqual({ published: 2, drafts: 0, total: 77, progress: 50 });
  });

  it('ignores invalid targets and counts', () => {
    const rows = [row('published', NaN, 5), row('published', 10, NaN), row('published', 10, -2), row('paused', Infinity, 4), row('draft', 20, -1)];
    expect(surveyOverview(rows)).toEqual({ published: 3, drafts: 1, total: 9, progress: 0 });
  });

  it('caps near-complete progress at 99 until met', () => {
    expect(surveyOverview([row('published', 1000, 999)])).toEqual({ published: 1, drafts: 0, total: 999, progress: 99 });
    expect(surveyOverview([row('published', 10, 10)])).toMatchObject({ progress: 100 });
  });

  it('returns null progress when no valid targets', () => {
    expect(surveyOverview([])).toEqual({ published: 0, drafts: 0, total: 0, progress: null });
    expect(surveyOverview([row('draft', 10, 0)])).toEqual({ published: 0, drafts: 1, total: 0, progress: null });
    expect(surveyOverview([row('published', NaN, 3)])).toEqual({ published: 1, drafts: 0, total: 3, progress: null });
  });

  it('does not mutate rows', () => {
    const rows = [row('published', 10, 5)];
    const snapshot = [{ ...rows[0] }];
    surveyOverview(rows);
    expect(rows).toEqual(snapshot);
  });
});

it('does not turn fractions or an unfinished goal into a full progress bar', () => {
  expect(goalPercent(4.5, 5)).toBe(0);
  expect(goalPercent(999, 1000)).toBe(99);
  expect(goalPercent(10, 5)).toBe(100);
  expect(goalPercent(1, 0)).toBeNull();
});
