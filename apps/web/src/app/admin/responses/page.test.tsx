import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AdminResponsesPage from './page';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => vi.resetAllMocks());

async function analyze(data: unknown) {
  const client = new QueryClient();
  vi.mocked(api.get).mockResolvedValueOnce({ data: [{
    id: 'review', surveyTitle: '圖書館 [已遮蔽]', antiCheatScore: 0, status: 'pending_review',
    suspiciousFlags: [], submittedAt: '2026-12-19T00:00:00Z', fillDurationSeconds: 16,
  }] }).mockResolvedValueOnce({ data });
  render(<QueryClientProvider client={client}><AdminResponsesPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'AI 分析' }));
}

const advice = { severity: 'low', reasoning: '未發現異常', recommendation: 'review_more' };

it.each([undefined, null, ['回覆較短']])('renders an advisory with signals %j without taking action', async signals => {
  await analyze({ ...advice, signals, extra: 'unexpected' });
  expect(await screen.findByText('未發現異常')).toBeTruthy();
  expect(screen.queryByText('unexpected')).toBeNull();
  if (signals) expect(screen.getByText('回覆較短')).toBeTruthy();
  expect(screen.getByText('圖書館 [已遮蔽]')).toBeTruthy();
  expect(screen.getByText('待人工審核')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

it('keeps the review open for manual handling when the AI result is malformed', async () => {
  await analyze({ ...advice, severity: 'undefined', signals: [{}], recommendation: 'approve' });
  expect(await screen.findByText(/請以人工判斷為主/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '核准有效' })).toBeTruthy();
  expect(screen.queryByText('未發現異常')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});
