import { expect, it } from 'vitest';
import { readSheet, summarizeSheet } from './local-sheet';
it('reads UTF8, quoted commas and embedded newlines, first id wins', () => {
  const table = readSheet('\ufeffID,"A,B"\r\n1,1\r\n1,2\r\n,1\r\n2,\r\n3,2\r\n4,3\r\n5,3\r\n6,5\r\n');
  expect(summarizeSheet(table, 0, 1)).toEqual({
    duplicate: 1,
    missingKey: 1,
    empty: 1,
    valid: 5,
    distinct: 4,
    mean: 2.8,
    top: 2,
  });
  expect(summarizeSheet(table, -1, 1).valid).toBe(7);
  expect(() => summarizeSheet(table, 0, 0)).toThrow();
  const res = summarizeSheet(readSheet('answer\n"contact\nname"\n=PRIVATE'), -1, 0);
  expect(res.mean).toBeNull();
  expect(res.top).toBeNull();
  expect(JSON.stringify(res)).not.toContain('PRIVATE');
});
it('fails closed on invalid widths, bad quoting, oversized and invalid inputs', () => {
  for (const s of [
    '1,2\n3',
    '"oops',
    'id\n',
    'a,\n1,2',
    'id\n\u0000',
    'id\n' + 'a'.repeat(16500),
    'id\n' + '1\n'.repeat(5001),
  ])
    expect(() => readSheet(s)).toThrow();
});
