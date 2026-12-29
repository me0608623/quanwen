import { describe, expect, it } from 'vitest';
import { filterMarked, pace, suggestions } from './retention';

const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
const marks = { a: 'saved', b: 'hidden', c: 'later' } as const;
const DAY = 86_400_000;
const opened = '1970-01-01T00:00:00.000Z'; // parses to 0, so `now` is the elapsed ms

describe('filterMarked', () => {
  it('all keeps unmarked rows, excludes hidden, preserves order and identity', () => {
    expect(filterMarked(rows, marks, 'all').map((r) => rows.indexOf(r))).toEqual([0, 2, 3]);
  });
  it('explicit views match only their own keys', () => {
    expect(filterMarked(rows, Object.create(marks), 'saved')).toEqual([]);
    expect(filterMarked(rows, Object.create(marks), 'all')).toEqual(rows);
    expect(filterMarked(rows, marks, 'saved').map((r) => r.id)).toEqual(['a']);
    expect(filterMarked(rows, marks, 'later').map((r) => r.id)).toEqual(['c']);
    expect(filterMarked(rows, marks, 'hidden').map((r) => r.id)).toEqual(['b']);
  });
});

describe('pace', () => {
  it('floors percent and projects remaining days from elapsed days', () => {
    expect(pace(5, 10, opened, 10 * DAY)).toEqual({ percent: 50, days: 10 });
    expect(pace(4, 10, opened, DAY)).toEqual({ percent: 40, days: 2 });
    expect(pace(2, 3, opened, 10 * DAY)).toEqual({ percent: 66, days: null });
    expect(pace(4, 10, opened, DAY - 1)).toEqual({ percent: 40, days: null });
    expect(pace(12, 10, opened, 10 * DAY)).toEqual({ percent: 100, days: 0 });
  });
  it('fails safe on invalid input', () => {
    for (const [c, t] of [
      [-1, 10],
      [1.5, 10],
      [5, 0],
      [5, 2.5],
    ] as const) {
      expect(pace(c, t, opened, 10 * DAY)).toEqual({ percent: 0, days: null });
    }
    expect(pace(5, 10, null, 10 * DAY)).toEqual({ percent: 50, days: null });
    expect(pace(5, 10, 'bad', NaN)).toEqual({ percent: 50, days: null });
  });
});

describe('suggestions', () => {
  it('matches the topic, falls back, and never echoes the input', () => {
    for (const [text, word] of [
      ['校園XYZ', '校園'],
      ['餐廳XYZ', '餐廳'],
      ['新產品XYZ', '產品'],
      ['XYZ', '體驗'],
    ] as const) {
      const out = suggestions(text);
      expect(out).toHaveLength(3);
      expect(out.join('')).toContain(word);
      expect(out.join('')).not.toContain('XYZ');
    }
  });
  it('returns a fresh array each call', () => {
    suggestions('XYZ').push('edited');
    expect(suggestions('XYZ')).toHaveLength(3);
  });
});
