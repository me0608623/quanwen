import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ANON_KEY, consumeResume, guestKey, OUTBOX_PREFIX } from '@/lib/draft-storage';
import { fetchUnfinished, useUnfinished } from '@/hooks/use-unfinished';
import { timeLeft, UnfinishedList } from './unfinished-list';

vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }));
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
  refetch: vi.fn(), urgent: 1 } as ReturnType<typeof useUnfinished>;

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
