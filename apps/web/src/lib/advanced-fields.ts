import type { Question } from 'survey-core';
import type { PublicQuestion } from '@/hooks/use-responses';
import { metricLabels, parseVector } from '../../../../packages/shared-types/survey-fields';

export const preparingImage = new WeakSet<Question>();
export const customFields = new WeakMap<Question, PublicQuestion>();
export function invalidVector(c: Record<string, unknown>, value: unknown) {
  if (!metricLabels(c).length || !value || (typeof value === 'string' && parseVector(c, value))) return;
  return c.variant === 'price'
    ? '請填妥四個非負整數價格，從低到高排列。'
    : '請填妥每一項的非負整數，合計須為 ' + c.total + ' 點。';
}
export function carryOptions(source: PublicQuestion, target: PublicQuestion, selected: unknown) {
  const ids = new Set(Array.isArray(selected) ? selected : []);
  const labels = new Set(source.options.filter((o) => ids.has(o.id)).map((o) => o.label.trim()));
  return target.options.filter((o) => labels.has(o.label.trim()));
}
