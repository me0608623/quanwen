import type { SurveyModel } from '@/lib/survey-models';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useGenerateAiInsights, useSavedAiInsights, type ReportType } from './use-surveys';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

it('reads each model and report type independently without generating on switch', async () => {
  const client = new QueryClient();
  const initialProps: { model: SurveyModel; reportType: ReportType } = {
    model: 'glm-4.7-flash', reportType: 'simple',
  };
  const other = { ...initialProps, model: 'glm-4.5-flash' as const };
  vi.mocked(api.get).mockResolvedValue({ data: { report: null } });
  vi.mocked(api.post).mockResolvedValue({ data: { ...other, summary: '第二款模型', persisted: true } });
  const { result, rerender, unmount } = renderHook(options => ({
    saved: useSavedAiInsights('survey', options),
    generate: useGenerateAiInsights('survey'),
  }), {
    initialProps,
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(result.current.saved.isSuccess).toBe(true));
  rerender(other);
  await waitFor(() => expect(result.current.saved.isSuccess).toBe(true));
  expect(api.get).toHaveBeenLastCalledWith('/ai/analyze-responses/saved', { params: { surveyId: 'survey', ...other } });
  expect(api.post).not.toHaveBeenCalled();
  await act(async () => { await result.current.generate.mutateAsync(other); });
  expect(api.post).toHaveBeenCalledWith('/ai/analyze-responses', { surveyId: 'survey', ...other }, expect.anything());
  rerender(initialProps);
  expect(result.current.saved.data?.report).toBeNull();
  rerender({ ...other, reportType: 'detailed' });
  await waitFor(() => expect(result.current.saved.data?.report).toBeNull());
  rerender(other);
  expect(result.current.saved.data?.report?.summary).toBe('第二款模型');
  expect(api.post).toHaveBeenCalledTimes(1);
  for (const fallbackReason of ['unavailable', 'no_data']) {
    vi.mocked(api.post).mockResolvedValueOnce({ data: { fallbackReason, persisted: false } });
    await act(async () => { await result.current.generate.mutateAsync(other); });
    expect(result.current.saved.data?.report?.summary).toBe('第二款模型');
  }
  vi.mocked(api.post).mockResolvedValueOnce({ data: { ...other, requestedModel: initialProps.model, summary: '備援報告', persisted: true } });
  rerender(initialProps);
  await act(async () => { await result.current.generate.mutateAsync(initialProps); });
  expect(result.current.saved.data?.report).toBeNull();
  rerender(other);
  expect(result.current.saved.data?.report?.summary).toBe('備援報告');
  unmount();
  client.clear();
});
