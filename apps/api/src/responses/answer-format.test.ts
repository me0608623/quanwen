import { expect, it } from 'vitest';
import { validateAnswerFormat } from './answer-format';

it.each([
  [{ inputType: 'numeric', minValue: -2, maxValue: 0 }, '-1.5', '1'],
  [{ inputType: 'numeric' }, '0', 'not a number'],
  [{ inputType: 'date' }, '2024-02-29', '2025-02-29'],
  [{ inputType: 'time' }, '23:59', '24:00'],
  [{ inputType: 'short', maxLength: 2 }, '正常', '超過了'],
] as const)('validates %o', (config, ok, bad) => {
  const q = { type: 'text', config, isRequired: true };
  expect(() => validateAnswerFormat(q, ok)).not.toThrow();
  expect(() => validateAnswerFormat(q, bad)).toThrow();
});

it('checks matrix membership and each required row', () => {
  const matrix = { rows: ['A', 'B'], columns: ['x', 'y'], multiple: false };
  const q = { type: 'matrix', config: { matrix }, isRequired: true };
  const check = (data: object) => validateAnswerFormat(q, JSON.stringify(data));
  expect(() => check({ A: 'x', B: 'y' })).not.toThrow();
  expect(() => check({ A: 'x' })).toThrow();
  expect(() => check({ A: 'x', B: 'z' })).toThrow();
  matrix.multiple = true;
  expect(() => check({ A: { x: true }, B: { x: false } })).toThrow();
  expect(() => check({ A: { x: true }, B: { y: true } })).not.toThrow();
});
