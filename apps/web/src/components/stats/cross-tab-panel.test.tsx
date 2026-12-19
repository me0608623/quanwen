import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useCrossTab } from '@/hooks/use-analytics';
import { CrossTabSection } from './cross-tab-panel';

vi.mock('@/hooks/use-analytics', () => ({ useCrossTab: vi.fn(() => ({})) }));

it('keeps long check titles selectable and clears a duplicate crossing', () => {
  const questionStats = [
    '您一次會借幾本書？',
    '活動通知：「文學創作工作坊」將在二樓舉行。依照通知，活動在哪一層樓？',
    '是否會推薦本館？',
  ].map((title, i) => ({ questionId: String(i), title, type: 'single_choice', totalAnswers: 1 }));
  render(<CrossTabSection surveyId="s" questionStats={questionStats} />);
  const a = screen.getByRole('combobox', { name: '交叉分析題目 A' }) as HTMLSelectElement;
  const b = screen.getByRole('combobox', { name: '交叉分析題目 B' }) as HTMLSelectElement;
  fireEvent.change(a, { target: { value: '0' } });
  fireEvent.change(b, { target: { value: '1' } });
  expect(b.selectedOptions[0].text).toBe(questionStats[1].title);
  expect(useCrossTab).toHaveBeenLastCalledWith('s', '0', '1', true);
  fireEvent.change(a, { target: { value: '1' } });
  expect(b.value).toBe('');
  expect(useCrossTab).toHaveBeenLastCalledWith('s', '1', '', false);
});
