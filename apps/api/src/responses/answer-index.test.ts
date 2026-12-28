import { describe, expect, it } from 'vitest';
import { groupByQuestion, indexAnswers } from './answer-index';

type Row = { responseId: string; questionId: string; value: number };
const row = (responseId: string, questionId: string, value: number): Row => ({ responseId, questionId, value });

describe('indexAnswers', () => {
  it('isolates lookups; first duplicate wins; exact references; missing rows', () => {
    const a = row('r1', 'q1', 1), b = row('r1', 'q1', 2), c = row('r2', 'q1', 3);
    const lookup = indexAnswers([a, b, c]);
    expect(lookup('r1', 'q1')).toBe(a);
    expect(lookup('r2', 'q1')).toBe(c);
    expect(lookup('r1', 'q2')).toBeUndefined();
    expect(lookup('zz', 'q1')).toBeUndefined();
    expect(indexAnswers([c])('r1', 'q1')).toBeUndefined();
  });
  it('supports delimiter and prototype-like keys', () => {
    const a = row('r:1', 'q', 1), b = row('r', '1:q', 2), c = row('__proto__', 'constructor', 3);
    const lookup = indexAnswers([a, b, c]);
    expect(lookup('r:1', 'q')).toBe(a);
    expect(lookup('r', '1:q')).toBe(b);
    expect(lookup('__proto__', 'constructor')).toBe(c);
    expect(lookup('r', 'q')).toBeUndefined();
  });
  it('never rereads questionId after indexing', () => {
    const reads = { count: 0 };
    const rows: Row[] = Array.from({ length: 10000 }, (_, i) => ({
      responseId: `r${i % 10}`,
      get questionId(): string { reads.count++; return `q${i}`; },
      value: i,
    }));
    const lookup = indexAnswers(rows);
    for (let i = 0; i < 10000; i += 97) expect(lookup(`r${i % 10}`, `q${i}`)?.value).toBe(i);
    expect(reads.count).toBe(10000);
  });
});

describe('groupByQuestion', () => {
  it('groups stably in first-seen key order with exact references', () => {
    const a = row('r1', 'q2', 1), b = row('r2', 'q1', 2), c = row('r3', 'q2', 3);
    const groups = groupByQuestion([a, b, c]);
    expect([...groups.keys()]).toEqual(['q2', 'q1']);
    expect(groups.get('q2')).toEqual([a, c]);
    expect(groups.get('q2')?.[0]).toBe(a);
    expect(groups.get('q1')).toEqual([b]);
    expect(groups.get('missing')).toBeUndefined();
  });
});
