import { expect, it } from 'vitest';
import { applyEditorSkips } from './editor-skip';

function visible(rule: object, selectedOptionIds: string[], labels = ['A', 'B']) {
  const questions = ['first', 'second', 'third'].map((id, sortOrder) => ({
    id,
    sortOrder,
    type: 'single_choice',
    config: sortOrder === 0 ? { skipLogic: [rule] } : null,
  }));
  const result = new Set(questions.map((q) => q.id));
  const options = labels.map((label, i) => ({ label, id: String(i), questionId: 'first' }));
  applyEditorSkips(questions.reverse(), new Map([['first', { selectedOptionIds }]]), options, result);
  return [...result];
}

it('keeps the target and only skips intervening questions for a matching answer', () => {
  const rule = { selectedOptionId: '1', skipToQuestionIndex: 2 };
  expect(visible(rule, ['1'])).toEqual(['first', 'third']);
  expect(visible(rule, ['0'])).toHaveLength(3);
});

it('only ends the demo on a unique matching label and prioritizes explicit IDs', () => {
  const rule = { selectedOptionLabel: 'B', skipToEnd: true };
  expect(visible(rule, ['1'])).toEqual(['first']);
  expect(visible(rule, ['1'], ['B', 'B'])).toHaveLength(3);
  expect(visible({ ...rule, selectedOptionId: '0' }, ['1'])).toHaveLength(3);
});

it('ignores invalid destinations and rules triggered by hidden answers', () => {
  expect(visible({ selectedOptionId: '1', skipToQuestionIndex: 20 }, ['1'])).toHaveLength(3);
  const result = new Set(['required']);
  applyEditorSkips(
    [
      {
        id: 'hidden',
        type: 'rating',
        sortOrder: 0,
        config: { skipLogic: [{ selectedRating: 3, skipToEnd: true }] },
      },
      { id: 'required', type: 'text', sortOrder: 1, config: null },
    ],
    new Map([['hidden', { ratingValue: 4 }]]),
    [],
    result,
  );
  expect([...result]).toEqual(['required']);
});

it('matches explicit rating operators, including zero, and preserves legacy thresholds', () => {
  for (const [ratingOperator, value, skip] of [['eq', 0, true], ['eq', 1, false], ['lte', 0, true], [undefined, 2, true]] as const) {
    const result = new Set(['a', 'b']);
    applyEditorSkips([
      { id: 'a', type: 'rating', sortOrder: 0, config: { skipLogic: [{ ratingOperator, selectedRating: 0, skipToEnd: true }] } },
      { id: 'b', type: 'text', sortOrder: 1, config: null },
    ], new Map([['a', { ratingValue: value }]]), [], result);
    expect(result.has('b')).toBe(!skip);
  }
});

it('requires an explicit end rule to skip past the last question', () => {
  expect(visible({ selectedOptionId: '1', skipToQuestionIndex: 3 }, ['1'])).toHaveLength(3);
  expect(visible({ selectedOptionId: '1', skipToEnd: true }, ['1'])).toEqual(['first']);
});

it.each([
  { selectedOptionLabel: '否' },
  { selectedOptionId: 'old-id', selectedOptionLabel: '否' },
  { selectedOptionId: 'no', selectedOptionLabel: '是' },
])('resolves a legacy boolean condition without stored options for %o', rule => {
  const questions = [
    { id: 'q1', type: 'single_choice', sortOrder: 0, config: { variant: 'yes_no', skipLogic: [{ ...rule, skipToEnd: true }] } },
    { id: 'q2', type: 'text', sortOrder: 1, config: null },
  ];
  for (const id of ['no', 'yes']) {
    const result = new Set(['q1', 'q2']);
    applyEditorSkips(questions, new Map([['q1', { selectedOptionIds: [id] }]]), [], result);
    expect(result.has('q2')).toBe(id === 'yes');
  }
});

it('舊版選項條件以實際選項為準，排序題只比第一名，隱藏題不能連鎖跳題', () => {
  const questions = ['first', 'middle', 'last'].map((id, sortOrder) => ({
    id, sortOrder, type: 'multiple_choice', config: { variant: 'ranking' },
  }));
  const rules = [
    { triggerQuestionId: 'middle', targetQuestionId: 'last', condition: 'is_empty', action: 'hide' },
    { triggerQuestionId: 'first', targetQuestionId: 'middle', condition: 'eq', value: 'B', action: 'hide' },
    { triggerQuestionId: 'first', targetQuestionId: 'last', condition: 'contains', value: 'A', action: 'hide' },
  ] as Parameters<typeof applyEditorSkips>[4];
  const visible = new Set(questions.map(q => q.id));
  applyEditorSkips(questions, new Map([['first', { selectedOptionIds: ['B', 'A'], textAnswer: 'A' }]]), [], visible, rules);
  expect([...visible]).toEqual(['first', 'last']);
});

it('混用新舊跳題時，只有看得到的未答題能觸發空白條件', () => {
  const questions = [
    { id: 'last', type: 'text', sortOrder: 40, config: null },
    { id: 'optional', type: 'text', sortOrder: 20, config: null },
    { id: 'first', type: 'rating', sortOrder: 10, config: {
      skipLogic: [{ selectedRating: 4, skipToQuestionIndex: 2 }],
    } },
  ];
  const rules = [{
    triggerQuestionId: 'optional', targetQuestionId: 'last', condition: 'is_empty', action: 'hide',
  }] as Parameters<typeof applyEditorSkips>[4];
  for (const ratingValue of [3, 4]) {
    const visible = new Set(questions.map(q => q.id));
    applyEditorSkips(questions, new Map([['first', { ratingValue }]]), [], visible, rules);
    expect(visible.has('optional')).toBe(ratingValue === 3);
    expect(visible.has('last')).toBe(ratingValue === 4);
  }
});

it.each(['neq','not_contains'] as const)('未填時省略和空物件不會造成不同的 %s 條件', condition => {
  const questions = ['a','b'].map((id,sortOrder)=>({id,type:'text',sortOrder}));
  for (const value of [undefined, {}, {textAnswer:' '}, {textAnswer:'不同'}]) {
    const visible=new Set(['a','b']);
    applyEditorSkips(questions, new Map(value ? [['a',value]]:[]), [],visible,[
      {triggerQuestionId:'a',targetQuestionId:'b',action:'hide',condition,value:'指定',sortOrder:0},
    ]);
    expect(visible.has('b')).toBe(value?.textAnswer!=='不同');
  }
});
