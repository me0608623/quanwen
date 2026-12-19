import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurveyPreviewPlayer } from './survey-preview-player';

vi.mock('next/dynamic', () => ({
  default: () => ({ survey }: { survey: { title: string } }) => <input aria-label={survey.title} />,
}));

afterEach(() => { vi.useRealTimers(); });

it('withdraws stale controls immediately and presents only the latest draft after edits', () => {
  vi.useFakeTimers();
  const player = (title: string) => <SurveyPreviewPlayer title={title} questions={[{ title: 'Q', type: 'text', sortOrder: 0, isRequired: true }]} />;
  const { rerender } = render(player('第一版'));
  expect(screen.getByLabelText('第一版')).toBeTruthy();
  rerender(player('第二版'));
  expect(screen.queryByRole('textbox')).toBeNull();
  act(() => { vi.advanceTimersByTime(200); });
  rerender(player('第三版'));
  act(() => { vi.advanceTimersByTime(100); });
  expect(screen.queryByRole('textbox')).toBeNull();
  act(() => { vi.advanceTimersByTime(200); });
  expect(screen.getByLabelText('第三版')).toBeTruthy();
});
