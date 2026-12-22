import { it, expect } from 'vitest';
import { frequencyConflict, explainedItems } from './review-risk';

const numberQuestion = {
  id: 'count',
  number: 4,
  title: '本月造訪「市立博物館」幾次？',
  type: 'text',
  config: { inputType: 'numeric' },
};
const follow = { id: 'why', number: 5, title: '請補充上一題的造訪經驗', type: 'text', config: {} };
function assess(
  count: string,
  text: string,
  first: Parameters<typeof frequencyConflict>[0][number] = numberQuestion,
  second = follow,
) {
  return frequencyConflict(
    [first, second],
    [
      { questionId: 'count', textAnswer: count, selectedOptionIds: ['option'] },
      { questionId: 'why', textAnswer: text, selectedOptionIds: null },
    ],
    [{ id: 'option', questionId: 'count', label: count }],
    new Set(['why']),
  );
}
it('routes explicit same-period count conflicts to review without retaining the answer text', () => {
  expect(assess('０', '我本月造訪了兩次，入口在東側。')).toMatch(/^Q4 與 Q5/);
  expect(assess('０', '我本月造訪了兩次，入口在東側。')).not.toContain('東側');
  expect(assess('兩次', '本月我一次也沒去過。', { ...numberQuestion, type: 'single_choice' })).toContain(
    '人工確認',
  );
  expect(assess('2', '我從未造訪。')).toContain('人工確認');
});
it('does not mix subjects, hidden questions, other periods or uncertain counts', () => {
  for (const text of [
    '本月我沒有去過。',
    '上個月我去過兩次。',
    '我希望每天都去過一次。',
    '朋友每天都去過。',
    '本月從未造訪。',
    '我去過兩次，但本月沒有。',
  ])
    expect(assess('0', text)).toBeNull();
  expect(
    assess('0', '我去過兩次。', numberQuestion, { ...follow, title: '你對科技館有什麼看法？' }),
  ).toBeNull();
  expect(assess('0', '我去過兩次。', numberQuestion, { ...follow, number: 6 })).toBeNull();
  expect(assess('0', '我去過兩次。', { ...numberQuestion, type: 'rating' })).toBeNull();
  expect(
    assess('0', '我去過兩次。', { ...numberQuestion, config: { inputType: 'numeric', encrypted: true } }),
  ).toBeNull();
  expect(assess('0 至 2 次', '我去過兩次。', { ...numberQuestion, type: 'single_choice' })).toBeNull();
});
it('requires both explanations to refer to the same item, not a bare citation in another entry', () => {
  expect([...explainedItems(['Q2', '第 4 題 與實際回答前後矛盾'])]).toEqual([4]);
  expect([...explainedItems(['Q2 / Q4', '內容過短'])]).toEqual([]);
});

import { admittedGuessing } from './review-risk';
it('flags explicit first-person admissions for review but excludes quotes and denials', () => {
  for (const text of ['我只是隨便填的。', '其實我亂選了', '我根本沒看題目。'])
    expect(admittedGuessing(text)).toBe(true);
  for (const text of ['我不是亂填的', '他說「我隨便填」', '如果我亂填的話', '沒有亂填', '這是我的意見'])
    expect(admittedGuessing(text)).toBe(false);
  expect([...explainedItems(['Q1 作答時間過快', '第 2 題 字數太短', 'Q3 未提供細節'])]).toEqual([]);
  expect([...explainedItems(['Q3 次數與前述記錄有矛盾'])]).toEqual([3]);
});
