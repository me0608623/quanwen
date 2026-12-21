import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { consumeResume } from '@/lib/draft-storage';
import NotificationsPage from './page';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), put: vi.fn() } }));

afterEach(() => { vi.resetAllMocks(); sessionStorage.clear(); });

it.each([true, false])('synchronizes the bell and only resumes an active deadline (%s)', async active => {
  const client = new QueryClient();
  const key = ['notifications', 'unread-count'];
  client.setQueryData(key, { count: 5 });
  const notice = { id: 'n1', type: 'system', isRead: false, title: '草稿即將到期', createdAt: new Date().toISOString(),
    metadata: { kind: 'draft_expiry', surveyId: 's1', expiresAt: Date.now() + (active ? 60000 : -60000) } };
  vi.mocked(api.get).mockResolvedValueOnce({ data: [notice] }).mockResolvedValue({ data: [{ ...notice, isRead: true }] });
  vi.mocked(api.put).mockResolvedValue({ data: {} });
  const view = render(<QueryClientProvider client={client}><NotificationsPage /></QueryClientProvider>);
  const entry = await screen.findByRole('button', { name: /草稿即將到期/ });
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ count: 1 }));
  fireEvent.click(entry);
  expect(push).toHaveBeenCalledWith(active ? '/tasks/s1' : '/tasks?tab=drafts');
  expect(consumeResume('s1', false)).toBe(active);
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/notifications/n1/read'));
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ count: 0 }));
  view.unmount();
  client.clear();
});

it('opens the merchant pilot from a system invitation and acknowledges it once', async () => {
  const client = new QueryClient();
  const invite = { id:'invite', type:'system', isRead:false, title:'店家封閉試營運邀請',
    createdAt:new Date().toISOString(), metadata:{kind:'merchant_pilot',pilotId:'trial'} };
  vi.mocked(api.get).mockResolvedValueOnce({ data:[invite] }).mockResolvedValue({ data:[{...invite,isRead:true}] });
  vi.mocked(api.put).mockResolvedValue({ data:{} });
  const view = render(<QueryClientProvider client={client}><NotificationsPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name:/店家封閉試營運邀請/ }));
  expect(push).toHaveBeenCalledWith('/dashboard/promotions');
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/notifications/invite/read'));
  expect(api.put).toHaveBeenCalledTimes(1);
  view.unmount();
  client.clear();
});
