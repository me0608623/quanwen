import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { currentPushDevice, enableDraftPush, pushUnavailable } from '@/lib/draft-push';
import { api } from '@/lib/api';
import { ANON_KEY, consumeResume, guestKey, OUTBOX_PREFIX } from '@/lib/draft-storage';
import { fetchUnfinished, useUnfinished } from '@/hooks/use-unfinished';
import { defaultReminder, guestSettings, nearExpiry } from '@/hooks/use-draft-reminders';
import { timeLeft, UnfinishedList } from './unfinished-list';

vi.mock('@/lib/draft-push', async original => ({
  ...await original<typeof import('@/lib/draft-push')>(), currentPushDevice: vi.fn(), enableDraftPush: vi.fn(), pushUnavailable: vi.fn(),
}));
vi.mock('@/lib/api', () => ({ api: { post: vi.fn(), get: vi.fn(), put: vi.fn() } }));
vi.mock('next/link', () => ({ default: ({ href, children, onClick }: {
  href: string; children: React.ReactNode; onClick: (e: React.MouseEvent) => void;
}) => <a href={href} onClick={e => { e.preventDefault(); onClick?.(e); }}>{children}</a> }));

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const id = '11111111-1111-4111-8111-111111111111';
const now = Date.UTC(2026, 0, 11, 1);
const item = { id, title: '滿意度', answered: 1, total: 2, updatedAt: now - 60000,
  expiresAt: now + 3600000, closesFirst: false, unsynced: false };
const state = { guest: true, now, items: [item], failed: false, loading: false, fetching: false,
  refetch: vi.fn(), urgent: 1, notice: { count: 0, dismiss: vi.fn() },
  reminders: { testPush: vi.fn(), testing: false, settings: defaultReminder, save: vi.fn(), refetch: vi.fn(), error: false, saving: false } } as ReturnType<typeof useUnfinished>;

it('shows Taipei time, an expiry alert and a scoped one-use quick resume', () => {
  render(<UnfinishedList state={state} />);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
  expect(screen.getByText(/08:59/)).toBeTruthy();
  expect(screen.getByText(/10:00/)).toBeTruthy();
  expect(screen.getByText('即將到期')).toBeTruthy();
  expect(screen.getByText('還剩 1 小時')).toBeTruthy();
  const link = screen.getByRole('link');
  expect(link.getAttribute('href')).toBe('/s/' + id);
  fireEvent.click(link);
  expect(consumeResume(id, true)).toBe(true);
  expect(consumeResume(id, true)).toBe(false);
  fireEvent.click(link);
  expect(consumeResume(id, false)).toBe(false);
});

it('distinguishes a complete unsent local form from an accepted response', () => {
  render(<UnfinishedList state={{ ...state, guest: false, items: [{
    ...item, answered: 2, unsynced: true, closesFirst: true,
  }] }} />);
  expect(screen.getByText(/尚未交卷/)).toBeTruthy();
  expect(screen.getByText(/本機草稿/)).toBeTruthy();
  expect(screen.getByText('即將截止')).toBeTruthy();
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tasks/' + id);
  expect(timeLeft(1)).toBe('不到 1 分鐘');
  expect(timeLeft(1000 * 60 * 61)).toBe('1 小時 1 分鐘');
});

it('does not pass the local answers or anonymous tokens to the member list', async () => {
  const scope = 'a'.repeat(64);
  localStorage.setItem(ANON_KEY, 'visitor');
  localStorage.setItem(guestKey(id), 'qw1.access');
  localStorage.setItem(OUTBOX_PREFIX + scope, JSON.stringify({
    id, scope, revision: id, time: Date.now(), snapshot: {
      answers: { q: 'private' }, startToken: 'timer', progress: { answered: 1, total: 2 },
    },
  }));
  vi.mocked(api.post).mockResolvedValue({ data: [] });
  await fetchUnfinished(false);
  const member = vi.mocked(api.post).mock.calls[0];
  expect(member[0]).toBe('/tasks/drafts');
  expect(JSON.stringify(member)).not.toMatch(/private|timer|visitor|qw1/);
  await fetchUnfinished(true);
  const guest = vi.mocked(api.post).mock.calls[1];
  expect(guest[1]).toMatchObject({ transfers: [{ id, token: 'qw1.access' }],
    pending: [{ id, scope, progress: { answered: 1, total: 2 } }] });
  expect(JSON.stringify(guest)).not.toMatch(/private|timer/);
});

it('removes an expired draft on focus even when a refresh would return stale metadata', async () => {
  const client = new QueryClient();
  vi.mocked(api.get).mockResolvedValue({ data: defaultReminder });
  const expiring = { ...item, expiresAt: Date.now() + 30000 };
  vi.mocked(api.post).mockResolvedValue({ data: [expiring] });
  function List() {
    const state = useUnfinished(false);
    return <UnfinishedList state={state} />;
  }
  const view = render(<QueryClientProvider client={client}><List /></QueryClientProvider>);
  expect(await screen.findByText('即將到期')).toBeTruthy();
  vi.useFakeTimers();
  vi.setSystemTime(expiring.expiresAt);
  fireEvent.focus(window);
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByText('目前沒有未完成的問卷')).toBeTruthy();
  view.unmount();
  client.clear();
});

function renderList(guest: boolean) {
  const client = new QueryClient();
  function List() {
    const state = useUnfinished(guest);
    return <UnfinishedList state={state} />;
  }
  const view = render(<QueryClientProvider client={client}><List /></QueryClientProvider>);
  return () => { view.unmount(); client.clear(); };
}

it('acknowledges guest notices across reloads, repeats after the selected wait and respects disabling', async () => {
  localStorage.setItem(ANON_KEY, 'guest');
  const expiring = { ...item, expiresAt: Date.now() + 50 * 60000 };
  vi.mocked(api.post).mockResolvedValue({ data: [expiring] });
  const close = renderList(true);
  fireEvent.click(await screen.findByText('知道了'));
  expect(screen.queryByText('知道了')).toBeNull();
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.change(screen.getByLabelText('提醒時間'), { target: { value: '60' } });
  fireEvent.change(screen.getByLabelText('提醒頻率'), { target: { value: '15' } });
  fireEvent.click(screen.getByText('儲存設定'));
  expect(await screen.findByText('已儲存提醒設定')).toBeTruthy();
  expect(guestSettings()).toMatchObject({ enabled: true, leadMinutes: 60, repeatMinutes: 15 });
  expect(api.put).not.toHaveBeenCalled();
  close();
  const cleanup = renderList(true);
  await screen.findByText('即將到期');
  expect(screen.queryByText('知道了')).toBeNull();
  vi.useFakeTimers();
  vi.advanceTimersByTime(14 * 60000);
  fireEvent.focus(window);
  expect(screen.queryByText('知道了')).toBeNull();
  vi.advanceTimersByTime(60000);
  fireEvent.focus(window);
  expect(screen.getAllByText('知道了')).toHaveLength(1);
  vi.useRealTimers();
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByText('儲存設定'));
  await screen.findByText('已儲存提醒設定');
  expect(guestSettings().enabled).toBe(false);
  expect(screen.queryByText('知道了')).toBeNull();
  expect(screen.queryByText('即將到期')).toBeNull();
  expect(screen.getByRole('progressbar')).toBeTruthy();
  cleanup();
});

it('retains the saved member preference on failure and prevents overlapping frequencies', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { ...defaultReminder, repeatMinutes: 60 } });
  vi.mocked(api.post).mockResolvedValue({ data: [] });
  vi.mocked(api.put).mockRejectedValueOnce(new Error('offline'));
  const cleanup = renderList(false);
  await screen.findByText(/提前 2 小時/);
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.change(screen.getByLabelText('提醒時間'), { target: { value: '30' } });
  expect((screen.getByLabelText('提醒頻率') as HTMLSelectElement).value).toBe('0');
  fireEvent.click(screen.getByText('儲存設定'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText(/提前 2 小時 ·/)).toBeTruthy();
  const next = { enabled: true, leadMinutes: 30, repeatMinutes: 0 };
  vi.mocked(api.put).mockResolvedValueOnce({ data: next });
  fireEvent.click(screen.getByText('儲存設定'));
  await waitFor(() => expect(screen.getByText('已儲存提醒設定')).toBeTruthy());
  expect(screen.getByText('提前 30 分鐘 · 只提醒一次')).toBeTruthy();
  expect(vi.mocked(api.put).mock.calls[1].slice(0, 2)).toEqual(['/tasks/drafts/reminders', { ...next,
    channels: { inApp: true, email: false, push: false } }]);
  cleanup();
});

it('includes the selected lead time but never notifies at or past expiry', () => {
  expect(nearExpiry(item, item.expiresAt - 7200001, defaultReminder)).toBe(false);
  expect(nearExpiry(item, item.expiresAt - 7200000, defaultReminder)).toBe(true);
  expect(nearExpiry(item, item.expiresAt, defaultReminder)).toBe(false);
});

it('lets a verified member choose email alone and blocks an empty selection', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { ...defaultReminder, emailStatus: 'ready', device: null } });
  vi.mocked(api.post).mockResolvedValue({ data: [] });
  const channels = { inApp: false, email: true, push: false };
  vi.mocked(api.put).mockResolvedValue({ data: { ...defaultReminder, channels, emailStatus: 'ready' } });
  const cleanup = renderList(false);
  await screen.findByText(/提前 2 小時/);
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.click(screen.getByLabelText('站內提醒'));
  expect(screen.getByRole('alert').textContent).toMatch(/至少/);
  expect((screen.getByText('儲存設定') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('電子郵件'));
  fireEvent.click(screen.getByText('儲存設定'));
  await screen.findByText('已儲存提醒設定');
  expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({ ...defaultReminder, channels });
  cleanup();
});

it('saves guest push consent without keeping credentials in preferences and unregisters on deselection', async () => {
  vi.mocked(pushUnavailable).mockReturnValue(null);
  vi.mocked(currentPushDevice).mockResolvedValue(null);
  vi.mocked(api.post).mockResolvedValue({ data: [{ ...item, expiresAt: Date.now() + 60000 }] });
  localStorage.setItem(ANON_KEY, id);
  const subscription = { endpoint: 'private-endpoint', keys: { auth: 'secret', p256dh: 'public' } };
  vi.mocked(enableDraftPush).mockResolvedValue(subscription);
  vi.mocked(api.put).mockResolvedValueOnce({ data: { device: 'hashed' } }).mockResolvedValueOnce({ data: { device: null } });
  const cleanup = renderList(true);
  await screen.findByText('知道了');
  fireEvent.click(screen.getByText('提醒設定'));
  expect((screen.getByLabelText('電子郵件') as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('手機推播'));
  fireEvent.click(screen.getByLabelText('站內提醒'));
  expect(enableDraftPush).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('儲存設定'));
  await screen.findByText('已儲存提醒設定');
  expect(screen.queryByText('知道了')).toBeNull();
  expect(api.put).toHaveBeenCalledWith('/public/tasks/drafts/reminders', {
    ...defaultReminder, channels: { email: false, inApp: false, push: true }, subscription,
  }, expect.objectContaining({ headers: { 'x-anon-token': id } }));
  expect(JSON.stringify(localStorage)).not.toMatch(/private-endpoint|secret/);
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.click(screen.getByLabelText('手機推播'));
  fireEvent.click(screen.getByLabelText('站內提醒'));
  fireEvent.click(screen.getByText('儲存設定'));
  await screen.findByText('已儲存提醒設定');
  expect(vi.mocked(api.put).mock.calls[1][1]).toEqual({ ...defaultReminder, channels: { email: false, inApp: true, push: false } });
  expect(enableDraftPush).toHaveBeenCalledOnce();
  cleanup();
});

it('tests only the enrolled browser, distinguishes acceptance from display and disables another send', async () => {
  const device = 'a'.repeat(64);
  const prefs = { ...defaultReminder, channels: { inApp: true, email: false, push: true } };
  localStorage.setItem(ANON_KEY, id);
  localStorage.setItem('qw_draft_reminder_v1', JSON.stringify(prefs));
  vi.mocked(api.get).mockResolvedValue({ data: { device } });
  vi.mocked(api.post).mockResolvedValue({ data: [] });
  vi.mocked(currentPushDevice).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(device);
  const cleanup = renderList(true);
  fireEvent.click(await screen.findByText('傳送測試推播'));
  expect(await screen.findByText(/請在提醒設定中重新綁定後再測試/)).toBeTruthy();
  expect(vi.mocked(api.post).mock.calls.filter(c => c[0].endsWith('/test-push'))).toHaveLength(0);
  const test = { requestedAt: Date.now(), accepted: true, displayed: false };
  vi.mocked(api.post).mockResolvedValueOnce({ data: { sent: true, test } });
  fireEvent.click(screen.getByText('傳送測試推播'));
  expect(await screen.findByText(/推播服務已受理/)).toBeTruthy();
  expect(api.post).toHaveBeenCalledWith('/public/tasks/drafts/reminders/test-push', { device },
    expect.objectContaining({ headers: { 'x-anon-token': id } }));
  expect((screen.getByText('5 分鐘後可重試') as HTMLButtonElement).disabled).toBe(true);
  vi.mocked(api.get).mockResolvedValue({ data: { device, test: { ...test, displayed: true } } });
  window.dispatchEvent(new StorageEvent('storage', { key: 'qw_draft_reminder_v1' }));
  expect(await screen.findByText(/裝置已回報顯示/)).toBeTruthy();
  cleanup();
});

it('saves in-app and push together and keeps the same subscription when changing frequency', async () => {
  const channels = { inApp: true, email: false, push: true };
  const subscription = { endpoint: 'private-endpoint', keys: { auth: 'secret', p256dh: 'public' } };
  localStorage.setItem(ANON_KEY, id);
  vi.mocked(api.post).mockResolvedValue({ data: [] });
  vi.mocked(api.put).mockResolvedValue({ data: { device: 'hashed' } });
  vi.mocked(currentPushDevice).mockResolvedValue('hashed');
  vi.mocked(enableDraftPush).mockResolvedValue(subscription);
  const cleanup = renderList(true);
  await screen.findByText(/提前 2 小時/);
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.click(screen.getByLabelText('手機推播'));
  fireEvent.click(screen.getByText('儲存設定'));
  await screen.findByText('站內提醒、手機推播');
  expect(await screen.findByText('手機推播已綁定這部裝置')).toBeTruthy();
  expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({ ...defaultReminder, channels, subscription });
  expect(guestSettings().channels).toEqual(channels);
  fireEvent.click(screen.getByText('提醒設定'));
  fireEvent.change(screen.getByLabelText('提醒頻率'), { target: { value: '30' } });
  fireEvent.click(screen.getByText('儲存設定'));
  await screen.findByText('提前 2 小時 · 每 30 分鐘提醒一次');
  expect(vi.mocked(api.put).mock.calls[1][1]).toEqual({ ...defaultReminder, channels, repeatMinutes: 30 });
  expect(enableDraftPush).toHaveBeenCalledOnce();
  cleanup();
});
