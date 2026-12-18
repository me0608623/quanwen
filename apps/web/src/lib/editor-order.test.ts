import { expect, it } from 'vitest';
import { duplicateAt, reindexQuestions } from './editor-order';
import { validateSurveyQuestions } from './survey-completeness';
import type { SurveyQuestion } from '@/hooks/use-surveys';

it('preserves destinations on insertion and flags a deleted destination', () => {
  const base: SurveyQuestion = { type: 'text', title: 'A', sortOrder: 0, isRequired: true };
  const questions: SurveyQuestion[] = [
    { ...base, type: 'single_choice', config: { sectionBreak: { name: 'Start' }, skipLogic: [{ selectedOptionId: 'a', skipToQuestionIndex: 2 }] },
      options: ['a','b'].map((id, sortOrder) => ({ id, label: id, sortOrder })) },
    { ...base, sortOrder: 1 }, { ...base, sortOrder: 2 },
  ];
  const list = duplicateAt(questions, 0);
  expect(list[0].config?.skipLogic).toEqual([{ selectedOptionId: 'a', skipToQuestionIndex: 3 }]);
  expect(list[1].config?.skipLogic).toEqual([{ selectedOptionId: list[1].options?.[0].id, skipToQuestionIndex: 3 }]);
  expect(list[1].config?.sectionBreak).toBeUndefined();
  expect(validateSurveyQuestions(list)).toEqual([]);
  expect(validateSurveyQuestions(reindexQuestions(list.slice(0, 3)))[0].message).toContain('跳題目標');
});
