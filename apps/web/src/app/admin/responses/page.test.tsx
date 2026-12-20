import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AdminResponsesPage from './page';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });

async function analyze(data: unknown) {
  const client = new QueryClient();
  vi.mocked(api.get).mockImplementation(async url => {
    if (url.endsWith('/recovery')) return { data: null };
    if (url.endsWith('/reward-backlog')) return { data: [] };
    if (url.endsWith('/ai-analysis')) return { data };
    return { data: [{
      id: 'review', surveyTitle: '圖書館 [已遮蔽]', antiCheatScore: 0, status: 'pending_review',
      suspiciousFlags: [], submittedAt: '2026-12-19T00:00:00Z', fillDurationSeconds: 16,
    }] };
  });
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

it('only retries an outstanding payment after confirmation and updates the list', async () => {
  let paid = false;
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.mocked(api.get).mockImplementation(async url => ({
    data: !paid && url.endsWith('/reward-backlog')
      ? [{ id: 'unpaid', surveyTitle: '回饋調查', amount: 12, status: 'failed' }] : [],
  }));
  vi.mocked(api.post).mockImplementation(async () => {
    paid = true;
    return { data: { message: '已入帳' } };
  });
  render(<QueryClientProvider client={new QueryClient()}><AdminResponsesPage /></QueryClientProvider>);
  const pay = await screen.findByRole('button', { name: '補發 12 問幣' });
  fireEvent.click(pay);
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('12 問幣'));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(pay);
  await waitFor(() => expect(screen.queryByText('問幣待補發')).toBeNull());
  expect(api.post).toHaveBeenCalledExactlyOnceWith('/admin/responses/unpaid/retry-reward');
});

it.each([409, 504])('refreshes the review queue after an uncertain or conflicting approval (%s)', async status => {
  let reviewed = false;
  vi.mocked(api.get).mockImplementation(async url => ({
    data: !reviewed && url.endsWith('/suspicious') ? [{
      id: 'stale', surveyTitle: '測試審核', antiCheatScore: 0, status: 'pending_review',
      suspiciousFlags: [], submittedAt: '2026-12-19T00:00:00Z', fillDurationSeconds: 20,
    }] : [],
  }));
  vi.mocked(api.post).mockImplementationOnce(async () => {
    reviewed = true;
    throw { response: { status, data: { message: '重新確認填答狀態' } } };
  });
  render(<QueryClientProvider client={new QueryClient()}><AdminResponsesPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: '核准有效' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '核准有效' })).toBeNull());
  expect(api.post).toHaveBeenCalledExactlyOnceWith('/admin/responses/stale/approve');
});

it('requires a specific explanation before rejecting a response', async () => {
  await analyze(advice);
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  fireEvent.click(screen.getByRole('button', { name: '標記無效' }));
  const confirm = screen.getByRole('button', { name: '確認退件' });
  const reason = screen.getByRole('textbox', { name: /退件原因/ });
  fireEvent.change(reason, { target: { value: '  短  ' } });
  fireEvent.click(confirm);
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.change(reason, { target: { value: '  重複填入無關文字  ' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith(
    '/admin/responses/review/reject', { reason: '重複填入無關文字' },
  ));
});

it('batches only eligible reviews, separates operational rates and clears stale selections', async () => {
  const base = { surveyTitle: '測試問卷', antiCheatScore: 10, suspiciousFlags: [], submittedAt: '2026-12-19T00:00:00Z', status: 'pending_review' };
  const queue = { waiting: 1, running: 0, retrying: 0, manual: 1 };
  const models = [{ model: 'glm-4.5-flash', calls: 4, successful: 3, latency: 1200 }];
  vi.mocked(api.get).mockImplementation(async url => {
    if (url.endsWith('/recovery')) return { data: { queue, models, appeals: { resolved: 2, overturned: 1 } } };
    if (url.endsWith('/reward-backlog')) return { data: [] };
    return { data: [
      { ...base, id: 'open', auditState: 'manual' }, { ...base, id: 'busy', auditState: 'retry' },
      { ...base, id: 'done', status: 'rewarded' }, { ...base, id: 'approved', manuallyApproved: true },
    ] };
  });
  vi.mocked(api.post).mockResolvedValue({ data: { queued: 1, skipped: 0 } });
  render(<QueryClientProvider client={new QueryClient()}><AdminResponsesPage /></QueryClientProvider>);
  expect(await screen.findByText(/呼叫成功 3\/4（75%）/)).toBeTruthy();
  expect(screen.getByText(/申訴改判率 50%/)).toBeTruthy();
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '排入重新審核（1）' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/admin/responses/review-batch', { ids: ['open'] }));
  expect(await screen.findByRole('button', { name: '排入重新審核（0）' })).toBeTruthy();
});

it('shows uncertain historical payments without a manual payout action', async () => {
  vi.mocked(api.get).mockImplementation(async url => ({
    data: url.endsWith('/reward-backlog') ? [
      { id: 'legacy-api', amount: 30, surveyTitle: '尚未核對', status: null },
      { id: 'aaaaaa03', amount: 50, surveyTitle: '咖啡', evidence: 'payee_mismatch' },
      { id: 'aaaaaa11', amount: 30, surveyTitle: '外送', evidence: 'missing' },
    ] : [],
  }));
  render(<QueryClientProvider client={new QueryClient()}><AdminResponsesPage /></QueryClientProvider>);
  expect(await screen.findByText('收款帳號不符')).toBeTruthy();
  expect(screen.getByText('缺少入帳證據')).toBeTruthy();
  expect(screen.getByText('等待後端核對')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /補發/ })).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});
