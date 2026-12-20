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
  await screen.findByText('50.0%');
  expect(screen.getByText('30.0%')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('統計期間'), { target: { value: '30' } });
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/admin/operations', { params: { days: 30 } }));
  await screen.findByText('75.0%');
});
