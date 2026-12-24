import { it, expect } from 'vitest';
import { buildFillModel } from './fill-model';
import { moveQuestion } from './editor-order';
import { validateSurveyQuestions } from './survey-completeness';
import type { PublicQuestion } from '@/hooks/use-responses';
const q = (
  id: string,
  type: PublicQuestion['type'],
  sortOrder: number,
  config: Record<string, unknown>,
): PublicQuestion => ({
  id,
  type,
  title: id,
  sortOrder,
  config,
  isRequired: true,
  options: type.endsWith('_choice')
    ? ['甲', '乙'].map((label, i) => ({ id: id + i, label, sortOrder: i }))
    : [],
});
it('carries only current selections, drops stale dependents and recomputes skips after restore', () => {
  const questions = [
    q('a', 'multiple_choice', 0, {}),
    q('b', 'multiple_choice', 1, {
      variant: 'carry',
      sourceIndex: 0,
      skipLogic: [{ selectedOptionId: 'b1', skipToEnd: true }],
    }),
    q('c', 'text', 2, {}),
  ];
  const model = buildFillModel({ title: '核選', questions });
  const visible = () =>
    model
      .getAllQuestions()
      .filter((f) => f.isVisible)
      .map((f) => f.name);
  expect(visible()).toEqual(['a', 'c']);
  model.restoreAnswers({ a: ['a1'], b: ['b1'], c: '舊答案' });
  expect(visible()).toEqual(['a', 'b']);
  expect(model.data).toEqual({ a: ['a1'], b: ['b1'] });
  model.setValue('a', ['a0']);
  expect(visible()).toEqual(['a', 'b', 'c']);
  expect(model.getValue('b') ?? []).toEqual([]);
  expect(validateSurveyQuestions(questions)).toEqual([]);
  expect(validateSurveyQuestions(moveQuestion(questions, 1, 0)).length).toBeGreaterThan(0);
});
it('uses numeric vector thresholds only on complete answers, including zero', () => {
  const questions = [
    q('budget', 'text', 0, {
      variant: 'allocation',
      total: 100,
      items: ['甲', '乙'],
      skipLogic: [{ metric: 1, ratingOperator: 'eq', threshold: 0, skipToEnd: true }],
    }),
    q('price', 'text', 1, { variant: 'price' }),
  ];
  const model = buildFillModel({ title: '研究', questions });
  model.setValue('budget', '[10,0]');
  expect(model.getProgressInfo().answeredQuestionCount).toBe(0);
  expect(model.validate()).toBe(false);
  model.setValue('budget', '[100,0]');
  expect(model.getQuestionByName('price').isVisible).toBe(false);
  expect(model.validate()).toBe(true);
  model.restoreAnswers({ budget: '[80,20]', price: '[50,40,60,80]' });
  expect(model.validate()).toBe(false);
  model.setValue('price', '[10,40,60,80]');
  expect(model.validate()).toBe(true);
});
