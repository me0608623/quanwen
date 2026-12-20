import { expect, it } from 'vitest';
import { duplicateAt, moveQuestion, reindexQuestions } from './editor-order';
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

it('keeps page breaks, reverse pairs and branches bound to the same questions on move', () => {
  const base: SurveyQuestion = { type: 'rating', title: 'A', sortOrder: 0, isRequired: true };
  const list: SurveyQuestion[] = [
    { ...base, config: { skipLogic: [{ selectedRating: 1, skipToQuestionIndex: 2 }] } },
    { ...base, title: 'B', sortOrder: 1, config: { reverseOfIndex: 2 } },
    { ...base, title: 'C', sortOrder: 2, config: { sectionBreak: { name: '評價' } } },
  ];
  const next = moveQuestion(list, 2, 1);
  expect(next.map(q => q.title)).toEqual(['A', 'C', 'B']);
  expect(next[0].config?.skipLogic).toEqual([{ selectedRating: 1, skipToQuestionIndex: 1 }]);
  expect(next[1].config?.sectionBreak).toEqual({ name: '評價' });
  expect(next[2].config?.reverseOfIndex).toBe(1);
  expect(moveQuestion(next, 1, 2)).toEqual(list);
  expect(validateSurveyQuestions(moveQuestion(next, 1, 0))[0].message).toContain('跳題目標');
  expect(moveQuestion(next, 0, -1)).toBe(next);
  expect(moveQuestion(next, 2, 3)).toBe(next);
});

it('permits the last duplicate and rejects a 51st question without modifying the draft', () => {
  const draft: SurveyQuestion[] = Array.from({ length: 49 }, (_, sortOrder) =>
    ({ type: 'text', title: '第 ' + (sortOrder + 1) + ' 題', sortOrder, isRequired: false }));
  const full = duplicateAt(draft, 48);
  expect(full).toHaveLength(50);
  expect(validateSurveyQuestions(full)).toEqual([]);
  expect(duplicateAt(full, 0)).toBe(full);
  expect(validateSurveyQuestions([...full, draft[0]])[0].message).toContain('50 題');
});

it.each(['option-1', 'legacy-no', 'no'])('preserves an imported yes/no rule on duplication (%s)', selectedOptionId => {
  const options = ['是', '否'].map((label, sortOrder) => ({
    label, sortOrder, id: selectedOptionId === 'option-1' ? undefined : ['legacy-yes', 'legacy-no'][sortOrder],
  }));
  const question: SurveyQuestion = {
    type: 'single_choice', title: '參加活動？', sortOrder: 0, isRequired: true, options,
    config: { variant: 'yes_no', skipLogic: [{ selectedOptionId, skipToQuestionIndex: 2 }] },
  };
  const next = duplicateAt([question,
    { type: 'text', title: '時間', sortOrder: 1, isRequired: true },
    { type: 'text', title: '意見', sortOrder: 2, isRequired: false },
  ], 0);
  expect(validateSurveyQuestions(next)).toEqual([]);
  expect(next[1].config?.skipLogic).toEqual([{ selectedOptionId: 'no', skipToQuestionIndex: 3 }]);
  expect(question.config?.skipLogic).toEqual([{ selectedOptionId, skipToQuestionIndex: 2 }]);
});
