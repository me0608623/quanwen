import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportProgress } from './report-progress';
const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/preview-ready', () => ({ previewClient: () => true }));
vi.mock('@/lib/session-owner', () => ({ sessionOwner: () => 'first' }));
vi.mock('@/lib/api', () => ({ api: { get } }));
afterEach(() => {
  cleanup();
  get.mockReset();
});
it('refreshes the quota and exposes the actual backup result on a reopened page without another POST', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const usage = vi.fn().mockResolvedValueOnce(1).mockResolvedValue(0);
  function Remaining() {
    const q = useQuery({ queryKey: ['user', 'ai-usage'], queryFn: usage });
    return <p>剩餘 {String(q.data)}</p>;
  }
  let done = false;
  get.mockImplementation(async (_path, { params }) => ({
    data: params.id
      ? {
          result: {
            model: 'glm-4.5-flash',
            requestedModel: 'glm-4.7-flash',
            summary: '六份測試答卷',
            reportType: 'simple',
            keyFindings: ['可核對重點'],
          },
        }
      : { id: 'job', state: done ? 'done' : 'running' },
  }));
  render(
    <QueryClientProvider client={client}>
      <Remaining />
      <ReportProgress kind="survey" subject="test" download={(r) => <span>{r.model} PDF</span>} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('剩餘 1')).toBeTruthy();
  expect(await screen.findByText(/正在分析/)).toBeTruthy();
  done = true;
  window.dispatchEvent(new Event('qw-report-state'));
  await waitFor(() => expect(screen.getByText('剩餘 0')).toBeTruthy());
  expect(await screen.findByText(/已自動切換至免費 GLM-4.5-Flash/)).toBeTruthy();
  fireEvent.click(screen.getByText('查看本次報告與下載'));
  expect(screen.getByText('六份測試答卷')).toBeTruthy();
  expect(screen.getByText('glm-4.5-flash PDF')).toBeTruthy();
  expect(usage).toHaveBeenCalledTimes(2);
});
