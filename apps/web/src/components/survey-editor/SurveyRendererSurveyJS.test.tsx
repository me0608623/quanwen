import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurveyRendererSurveyJS } from './SurveyRendererSurveyJS';

afterEach(() => vi.unstubAllGlobals());

it('submits once on a rapid double click and allows a corrected retry after rejection', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const survey = {
    title: '測試問卷',
    questions: [{ id: 'q1', type: 'text' as const, title: '意見', sortOrder: 0, isRequired: true, options: [] }],
  };
  let rejectFirst!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { rejectFirst = reject; });
  const onSubmit = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
  const form = <SurveyRendererSurveyJS survey={survey} onSubmit={onSubmit} />;
  const { rerender } = render(form);
  const input = screen.getByRole('textbox');
  fireEvent.input(input, { target: { value: '第一次' } });
  const submit = screen.getByRole('button', { name: '送出填答' });
  fireEvent.click(submit);
  rerender(<SurveyRendererSurveyJS survey={survey} onSubmit={onSubmit} submitting={false} />);
  fireEvent.click(screen.getByRole('button', { name: '送出填答' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith([{ questionId: 'q1', textAnswer: '第一次' }]);

  await act(async () => { rejectFirst(new Error('稍後重試')); });
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('第一次');
  fireEvent.input(screen.getByRole('textbox'), { target: { value: '已更新' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出填答' })); });
  expect(onSubmit).toHaveBeenCalledTimes(2);
  expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: 'q1', textAnswer: '已更新' }]);
  expect(screen.queryByRole('button', { name: '送出填答' })).toBeNull();
});
