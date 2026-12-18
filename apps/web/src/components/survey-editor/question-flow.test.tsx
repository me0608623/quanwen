import { render, screen, fireEvent } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import { QuestionFlow } from './question-flow';
import type { SurveyQuestion } from '@/hooks/use-surveys';

const base: SurveyQuestion = { type: 'text', title: '意見', sortOrder: 2, isRequired: true };

it('shows branches, page names, the default route and the selected destination', () => {
  const onSelect = vi.fn();
  render(<QuestionFlow onSelect={onSelect} questions={[
    { ...base, title: '餐點', sortOrder: 0, type: 'multiple_choice',
      options: [{ id: 'x', label: '紅茶', sortOrder: 0 }],
      config: { skipLogic: [{ selectedOptionId: 'x', skipToQuestionIndex: 2 }] } },
    { ...base, title: '滿意度', sortOrder: 1, type: 'rating',
      config: { skipLogic: [{ selectedRating: 0, ratingOperator: 'lte', skipToEnd: true }] } },
    { ...base, config: { sectionBreak: { name: '回饋' } } },
  ]} />);
  expect(screen.getByText('第 2 頁 回饋')).toBeTruthy();
  expect(screen.getAllByText('未符合時繼續')).toHaveLength(2);
  fireEvent.click(screen.getByText('包含 紅茶 → Q3 意見'));
  expect(onSelect).toHaveBeenCalledWith(2);
  fireEvent.click(screen.getByText('評分 ≤ 0 → 結束問卷'));
  expect(onSelect).toHaveBeenLastCalledWith(1);
});

it('sends broken destinations back to the rule source for repair', () => {
  const onSelect = vi.fn();
  render(<QuestionFlow onSelect={onSelect} questions={[
    { ...base, type: 'single_choice', config: { variant: 'yes_no', skipLogic: [{ selectedOptionId: 'no', skipToQuestionIndex: 5 }] } },
  ]} />);
  fireEvent.click(screen.getByText('否 → 請重選目標'));
  expect(onSelect).toHaveBeenCalledWith(0);
});
