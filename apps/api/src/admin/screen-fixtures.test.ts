import { describe, expect, it } from 'vitest';
import { screenFixtures } from './screen-fixtures';

const KINDS = ['careful', 'quick', 'uniform', 'guess', 'conflict', 'pattern'] as const;

describe('screenFixtures', () => {
  it('returns the same output twice', () => {
    expect(screenFixtures()).toEqual(screenFixtures());
  });

  it('returns 1200 rows with balanced kinds and labels', () => {
    const rows = screenFixtures();
    expect(rows).toHaveLength(1200);
    for (const kind of KINDS) {
      expect(rows.filter((r) => r.kind === kind)).toHaveLength(200);
    }
    expect(rows.filter((r) => r.label === 'valid')).toHaveLength(600);
    expect(rows.filter((r) => r.label === 'invalid')).toHaveLength(600);
    expect(new Set(rows.map((r) => r.seconds)).size).toBeGreaterThan(1);
    expect(new Set(rows.map((r) => r.text)).size).toBeGreaterThan(1);
  });

  it('gives every row 12 integer ratings from 1 to 5', () => {
    for (const row of screenFixtures()) {
      expect(row.answers).toHaveLength(12);
      for (const value of row.answers) {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(1);
        expect(value).toBeLessThanOrEqual(5);
      }
      expect(row.seconds).toBeGreaterThan(0);
    }
  });

  it('pairs identical constant ratings for uniform and pattern', () => {
    const rows = screenFixtures();
    const uniform = rows.filter((r) => r.kind === 'uniform');
    const pattern = rows.filter((r) => r.kind === 'pattern');
    uniform.forEach((u, i) => {
      expect(u.answers.every((v) => v === u.answers[0])).toBe(true);
      expect(pattern[i]?.answers).toEqual(u.answers);
    });
  });

  it('uses type-specific text and counts', () => {
    for (const row of screenFixtures()) {
      if (row.kind === 'guess') {
        expect(row.text.startsWith('我隨便選，')).toBe(true);
        expect(row.label).toBe('invalid');
      } else if (row.kind === 'conflict') {
        expect(row.text.startsWith('我本月每天都使用，')).toBe(true);
        expect(row.count).toBe('零次');
        expect(row.label).toBe('invalid');
      } else {
        expect(row.count).toBe('兩次');
        expect(row.label).toBe(row.kind === 'pattern' ? 'invalid' : 'valid');
      }
    }
  });
});
