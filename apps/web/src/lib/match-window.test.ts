import { expect, it } from 'vitest';
import { fitOrder, fits } from './match-window';
const a = { id: 'a', category: 'A', targetCount: 20, completedCount: 10 };
const rows = [a, { ...a, id: 'b' }, { ...a, id: 'c', category: 'B' }];
it('mixes categories, prioritises explicit intent and preserves input', () => {
  expect(fitOrder(rows, {}).map((r) => r.id)).toEqual(['a', 'c', 'b']);
  expect(fitOrder(rows, { b: 'later' })[0]?.id).toBe('b');
  expect(fitOrder([...rows, { ...a, id: 'd', completedCount: 0 }], {})[0]?.id).toBe('d');
  expect(rows[0]).toBe(a);
  const many = Array.from({ length: 100 }, (_, i) => ({ ...a, id: String(i) }));
  expect(new Set(fitOrder(many, {}))).toEqual(new Set(many));
});
it('does not invent a duration', () => {
  expect(fits(a, 3)).toBe(false);
  expect(fits({ ...a, estimatedMinutes: 3 }, 3)).toBe(true);
  expect(fits({ ...a, estimatedMinutes: 4 }, 3)).toBe(false);
  expect(fits(a, 0)).toBe(true);
});
