import { cleanup, render, fireEvent, screen } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { Starter, EditorGuide } from './member-guide';
afterEach(cleanup);
it('walks a new member to the editor and back to step one', () => {
  render(<Starter />);
  expect(screen.getByText('從研究目的開始')).toBeTruthy();
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByText('下一步'));
  expect(screen.getByRole('link').getAttribute('href')).toBe('/dashboard/surveys/new');
  fireEvent.click(screen.getByText('回到開頭'));
  expect(screen.getByText('從研究目的開始')).toBeTruthy();
});
it('moves a selected item, opens preview and routes incomplete questions to their editor', () => {
  const move = vi.fn(),
    go = vi.fn(),
    preview = vi.fn();
  render(
    <EditorGuide
      title="研究"
      current={0}
      minutes="5"
      questions={[
        { type: 'text', title: '第一題' },
        { type: 'text', title: '' },
      ]}
      go={go}
      move={move}
      preview={preview}
    />,
  );
  fireEvent.click(screen.getByText(/第 2 題.*↗/));
  expect(go).toHaveBeenCalledWith(1);
  fireEvent.change(screen.getByLabelText('目標題號'), { target: { value: '1' } });
  fireEvent.click(screen.getByText('移動'));
  expect(move).toHaveBeenCalledWith(0, 1);
  fireEvent.click(screen.getByText('手機試填'));
  expect(preview).toHaveBeenCalledOnce();
});
