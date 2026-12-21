import { FinanceReport } from './finance';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { it, expect, vi, afterEach } from 'vitest';
import { api } from '@/lib/api';
import { useMe } from '@/hooks/use-auth';
import Page from './page';

vi.mock('@/hooks/use-auth', () => ({ useMe: vi.fn() }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));
afterEach(() => vi.resetAllMocks());
function show(role: string) {
  vi.mocked(useMe).mockReturnValue({ data: { id: 'test', role } } as ReturnType<typeof useMe>);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
}
it('does not fetch operations for publishers', () => {
  show('surveyor');
  expect(api.get).not.toHaveBeenCalled();
  expect(screen.getByText('限管理員查看。')).toBeTruthy();
});
it('renders real denominators and switches days without carrying totals forward', async () => {
  const day = { day: '2026-10-09', submitted: 4, pending: 1, valid: 2, published: 1, joined: 8 };
  const data = {
    monitor: {
      signals: {
        flagged: 7,
        bursts: 1,
        overdue: 0,
        difference: 2,
        unbalanced: 1,
        spikes: 0,
        inconsistent: 0,
        outstanding: 5,
        manual: 1,
        late: 1,
      },
      checkedAt: '2026-10-09T16:35:00Z',
      tables: 59,
      issues: ['背景任務逾期'],
    },
    since: day.day,
    until: day.day,
    daily: [day],
    cash: 3210,
    locked: 20,
    rewards: 70,
    spent: 0,
    invites: 0,
    activated: 0,
    views: 10,
    clicks: 3,
    surveyClicks: 2,
    conversions: 0,
    slow: [],
    brands: [],
  };
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data })
    .mockResolvedValueOnce({ data: { ...data, daily: [{ ...day, valid: 3 }] } });
  show('admin');
  expect(await screen.findByText('逐戶差額 2 問幣')).toBeTruthy();
  expect(screen.getByText('高風險或退件 7 份')).toBeTruthy();
  expect(screen.getByText('紀錄異常 0 張')).toBeTruthy();
  expect(screen.getByText('逾期 1 件 · 待人工 1 件')).toBeTruthy();
  await screen.findByText('50.0%');
  expect(screen.getByText(/最近還原驗證.*10\/10.*00:35.*59 張資料表/)).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('背景任務逾期');
  expect(screen.getByText('30.0%')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('統計期間'), { target: { value: '30' } });
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admin/operations', { params: { days: 30 } }));
  await screen.findByText('75.0%');
});

it('keeps deposits, refunded escrow and point revenues out of net contribution', () => {
  render(
    <FinanceReport
      data={{
        models: [
          { model: 'survey', fees: 12, rewards: 100, returned: 400, subsidy: 0 },
          { model: 'rush', fees: 0, rewards: 0, returned: 0, subsidy: 55 },
        ],
        adPoints: 80,
        subscriptionPoints: 30,
        issuedPoints: 10,
        deposits: 5000,
        depositReturns: 200,
        vouchers: 70,
        adjustments: 25,
        incomplete: 1,
      }}
    />,
  );
  expect(screen.getByText('-43')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('1 筆');
});
