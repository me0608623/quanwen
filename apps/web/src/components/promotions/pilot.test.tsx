import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi, afterEach } from 'vitest';
import { api } from '@/lib/api';
import { costs, followStatus, stats, type Pilot } from './pilot-model';
import { PilotShop } from './pilot-shop';
import { PilotAdmin } from './pilot-admin';

const reply = {
  choice: 'maybe' as const,
  revision: 1,
  reason: '考慮預算',
  followOn: '2027-01-12',
  submittedAt: '2027-01-01T12:00Z',
  contactedAt: null,
};
const pilot: Pilot = {
  id: 'pilot',
  name: '測試店家',
  state: 'accepted',
  enterpriseId: 'company',
  invitedAt: '2027-01-01T12:00Z',
  expiresAt: '2027-01-08T12:00Z',
  changedAt: '2027-01-01T12:00Z',
  acceptedAt: '2027-01-01T12:00Z',
  valid: 2,
  paid: 2,
  pending: 1,
  gross: 22,
  reimbursed: 5,
  points: 3,
  issued: 2,
  redeemed: 1,
  visitors: 1,
  fresh: 1,
  history: [reply],
  survey: {
    id: 'survey',
    title: '體驗問卷',
    status: 'published',
    tracked: true,
    target: 5,
    reward: 10,
    tier: 'standard',
    questions: 5,
    publishedAt: null,
    expiresAt: null,
    couponUntil: null,
    coupon: '好禮',
    brand: true,
    restricted: true,
  },
};
function mount(ui: React.ReactNode, data: unknown) {
  vi.spyOn(api, 'get').mockResolvedValue({ data });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
afterEach(() => {
  vi.restoreAllMocks();
});
it('separates net cost from points and keeps missing denominators distinct from zero', () => {
  expect(costs(pilot)).toEqual({ net: 17, per: '8.50 問幣', redemption: '50.0%', visit: '17.00 問幣' });
  expect(costs({ ...pilot, valid: 0, issued: 0, visitors: 0 })).toMatchObject({
    per: '—',
    redemption: '—',
    visit: '—',
  });
  expect(costs({ ...pilot, gross: 5 })).toMatchObject({ per: '0.00 問幣' });
});
it('separates invited seats from active, counts one current answer per reporting shop', () => {
  const r = stats([
    pilot,
    { ...pilot, history: [] },
    { ...pilot, history: [{ ...reply, choice: 'yes' }, reply] },
    { ...pilot, state: 'declined' },
    { ...pilot, state: 'invited' },
    { ...pilot, state: 'expired' },
  ]);
  expect(r).toMatchObject({ seats: 4, joined: 3, launched: 3, replies: 2, willing: 1 });
  expect(followStatus(reply, '2027-01-11')).toBe('已排定');
  expect(followStatus(reply, '2027-01-12')).toBe('待聯絡');
  expect(followStatus({ ...reply, contactedAt: '2027-01-12T01:00Z' })).toBe('已聯絡');
});
it('never assigns a callback to a merchant opting out', async () => {
  mount(<PilotShop id="company" />, { pilot, options: [] });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
  fireEvent.click(await screen.findByRole('radio', { name: '願意續購' }));
  fireEvent.change(screen.getByLabelText('希望聯絡日期'), { target: { value: '2099-01-01' } });
  fireEvent.click(screen.getByRole('radio', { name: '暫不續購' }));
  fireEvent.click(screen.getByText('更新續購意願'));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/promotions/pilot/pilot/intent', {
      choice: 'no',
      revision: 1,
      reason: '',
      followOn: null,
    }),
  );
});
it('only allows a draft on initial setup and requires a benefit', async () => {
  mount(<PilotShop id="company" />, { pilot: { ...pilot, survey: null }, options: [] });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
  const save = await screen.findByRole('button', { name: '建立試營運草稿' });
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText('到店優惠內容'), { target: { value: '招待茶飲' } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/promotions/pilot/pilot/survey', {
      target: 20,
      reward: 10,
      coupon: '招待茶飲',
    }),
  );
});
it('does not invite a sixth store or count an unreported response as negative', async () => {
  mount(
    <PilotAdmin companies={[]} adminId="admin" />,
    Array.from({ length: 5 }, (_, i) => ({
      ...pilot,
      id: String(i),
      history: i === 0 ? [{ ...reply, choice: 'yes' }] : [],
    })),
  );
  expect(await screen.findByText(/本輪名額已滿/)).toBeTruthy();
  expect(screen.queryByText('發送站內邀請')).toBeNull();
  expect(screen.getByText('100.0%')).toBeTruthy();
});

it('weights cost by replies and redemption by coupons, excluding archived or pending shops', () => {
  const result = stats([
    pilot,
    { ...pilot, valid: 8, issued: 3, redeemed: 0, gross: 33, reimbursed: 0 },
    { ...pilot, state: 'ended' },
  ]);
  expect(result.summary).toEqual({
    net: 50,
    valid: 10,
    per: '5.00 問幣',
    redeemed: 1,
    issued: 5,
    redemption: '20.0%',
    points: 6,
  });
});
it('marks old callbacks as superseded and disables invitations with no eligible shop', async () => {
  const rows = [{ ...pilot, history: [{ ...reply, revision: 2, followOn: null }, reply] }];
  mount(<PilotAdmin companies={[]} adminId="admin" />, rows);
  expect(await screen.findByText(/已被新回覆取代/)).toBeTruthy();
  expect(screen.getByLabelText('邀請已認證店家').hasAttribute('disabled')).toBe(true);
  expect(screen.queryByText(/登記已聯絡/)).toBeNull();
});
