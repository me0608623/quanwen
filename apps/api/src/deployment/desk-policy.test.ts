import { describe, expect, it } from 'vitest';
import { confirmation, queueSummary } from './desk-policy';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-06-15T12:00:00Z');
const ago = (hours: number): string => new Date(Math.round(NOW - hours * HOUR)).toISOString();
const row = (kind: string, created: string | Date) => ({ kind, created });

describe('queueSummary', () => {
  it('returns an empty summary for no rows', () => {
    expect(queueSummary([], NOW)).toEqual({
      open: 0,
      overdue: 0,
      oldestHours: null,
    });
  });

  const DEADLINE_CASES: [string, number][] = [
    ['grant', 24],
    ['report', 12],
    ['support', 24],
    ['review', 24],
    ['appeal', 48],
    ['enterprise', 48],
    ['other', 24],
    ['constructor', 24],
    ['__proto__', 24],
    ['toString', 24],
    ['', 24],
  ];

  it.each(DEADLINE_CASES)('applies to kind %j with deadline %i', (kind, hours) => {
    expect(queueSummary([row(kind, ago(hours - 1))], NOW)).toEqual({
      open: 1,
      overdue: 0,
      oldestHours: hours - 1,
    });
    expect(queueSummary([row(kind, ago(hours))], NOW)).toEqual({
      open: 1,
      overdue: 1,
      oldestHours: hours,
    });
  });

  it('treats the deadline as inclusive to the millisecond', () => {
    const overdueAt = (ms: number): number => queueSummary([row('report', new Date(NOW - ms))], NOW).overdue;
    expect(overdueAt(12 * HOUR + 1)).toBe(1);
    expect(overdueAt(12 * HOUR)).toBe(1);
    expect(overdueAt(12 * HOUR - 1)).toBe(0);
  });

  it('counts a row created exactly at now without marking it overdue', () => {
    expect(queueSummary([row('appeal', new Date(NOW))], NOW)).toEqual({
      open: 1,
      overdue: 0,
      oldestHours: 0,
    });
  });

  it('floors the oldest age in hours across ISO strings and Dates', () => {
    const rows = [row('grant', ago(5.9)), row('grant', new Date(NOW - 2 * HOUR)), row('grant', ago(30.5))];
    expect(queueSummary(rows, NOW)).toEqual({
      open: 3,
      overdue: 1,
      oldestHours: 30,
    });
  });

  it('ignores invalid and future times for age and overdue but still counts the rows', () => {
    const rows = [
      row('appeal', 'not-a-date'),
      row('appeal', ''),
      row('appeal', new Date(NaN)),
      row('appeal', new Date(NOW + 1)),
      row('appeal', ago(-100)),
      row('grant', ago(1)),
    ];
    expect(queueSummary(rows, NOW)).toEqual({
      open: 6,
      overdue: 0,
      oldestHours: 1,
    });
    expect(queueSummary(rows.slice(0, 5), NOW)).toEqual({
      open: 5,
      overdue: 0,
      oldestHours: null,
    });
  });

  it('aggregates mixed rows', () => {
    const rows = [
      row('report', ago(12)),
      row('report', ago(11.99)),
      row('appeal', ago(47)),
      row('appeal', ago(48)),
      row('enterprise', ago(48)),
      row('other', ago(24)),
      row('grant', ago(23.99)),
    ];
    expect(queueSummary(rows, NOW)).toEqual({
      open: 7,
      overdue: 4,
      oldestHours: 48,
    });
  });
});

describe('confirmation', () => {
  const KNOWN = [
    'feature',
    'enterprise',
    'suspend',
    'grantCoins',
    'restore',
    'decline',
    'pauseSurvey',
    'denyResponse',
    'approveResponse',
    'resolveAlert',
    'closeTicket',
  ];

  it('returns a distinct short Chinese name for every known action', () => {
    const names = KNOWN.map(confirmation);
    expect(names.every((name) => typeof name === 'string' && /^[\u4e00-\u9fff]{2,6}$/.test(name))).toBe(true);
    expect(new Set(names).size).toBe(KNOWN.length);
    expect(confirmation('grantCoins')).toBe('發放問幣');
  });

  const UNKNOWN = [
    'constructor',
    '__proto__',
    'toString',
    'hasOwnProperty',
    '',
    'grantcoins',
    'GrantCoins',
    'grantCoins ',
    ' closeTicket',
    'feature2',
    'survey',
  ];

  it.each(UNKNOWN)('returns null for unknown action %j', (action) => {
    expect(confirmation(action)).toBeNull();
  });
});
