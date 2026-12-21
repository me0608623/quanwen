import { IssuePass, TesterPass } from './pilot-passes';
import { Merchant } from './merchant';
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
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
afterEach(() => {
  vi.restoreAllMocks();
});
it('separates net cost from points and keeps missing denominators distinct from zero', () => {
  expect(costs(pilot)).toEqual({
    net: 17,
    per: '8.50 問幣',
    redemption: '50.0%',
    visit: '17.00 問幣',
  });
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
  expect(r).toMatchObject({
    seats: 4,
    joined: 3,
    launched: 3,
    replies: 2,
    willing: 1,
  });
  expect(followStatus(reply, '2027-01-11')).toBe('已排定');
  expect(followStatus(reply, '2027-01-12')).toBe('待聯絡');
  expect(followStatus({ ...reply, contactedAt: '2027-01-12T01:00Z' })).toBe('已聯絡');
});
it('never assigns a callback to a merchant opting out', async () => {
  mount(<PilotShop id="company" />, { pilot, options: [] });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
  fireEvent.click(await screen.findByRole('radio', { name: '願意續購' }));
  fireEvent.change(screen.getByLabelText('希望聯絡日期'), {
    target: { value: '2099-01-01' },
  });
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
  mount(<PilotShop id="company" />, {
    pilot: { ...pilot, survey: null },
    options: [],
    feeRate: 0.1,
  });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
  const save = await screen.findByRole('button', { name: '建立試營運草稿' });
  expect(save.hasAttribute('disabled')).toBe(true);
  expect(screen.getByText('預計預留 220 問幣')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('每份問幣'), {
    target: { value: '4' },
  });
  expect(screen.getByText('預計預留 100 問幣')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('優惠券效期'), {
    target: { value: '60' },
  });
  fireEvent.change(screen.getByLabelText('到店優惠內容'), {
    target: { value: '招待茶飲' },
  });
  fireEvent.click(save);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/promotions/pilot/pilot/survey', {
      target: 20,
      reward: 4,
      validity: 60,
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

it('handles separated invitation codes and never puts the secret in a URL', async () => {
  mount(<TesterPass />, {});
  fireEvent.click(screen.getByText(/封閉試填 · 輸入邀請碼/));
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { alias: 'AAAA0000FFFF' } })
    .mockResolvedValueOnce({ data: { surveyId: 'survey' } });
  fireEvent.click(screen.getByText('取得我的試填代號'));
  await screen.findByText('AAAA-0000-FFFF');
  fireEvent.change(screen.getByLabelText('封閉試填邀請碼'), {
    target: { value: 'aaaa-0000-1111-2222-0000' },
  });
  fireEvent.click(screen.getByText('加入封閉試填'));
  expect((await screen.findByText('開啟試填問卷')).getAttribute('href')).toBe('/tasks/survey');
  expect(post).toHaveBeenLastCalledWith('/promotions/pilot-passes/claim', { code: 'AAAA0000111122220000' });
  expect((screen.getByLabelText('封閉試填邀請碼') as HTMLInputElement).value).toBe('');
});
it('creates a targeted invitation and can hide the one-time value', async () => {
  mount(<IssuePass id="pilot" />, []);
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: { id: 'pass', code: '00001111222233334444', expiresAt: '2027-04-25T12:00:00Z' },
    });
  fireEvent.change(screen.getByLabelText('填答者試填代號'), { target: { value: 'aaaa-1111-ffff' } });
  fireEvent.click(screen.getByText('產生邀請碼'));
  await screen.findByText('0000-1111-2222-3333-4444');
  expect(post).toHaveBeenLastCalledWith('/promotions/pilot-passes/pilot/issue', { alias: 'AAAA1111FFFF' });
  fireEvent.click(screen.getByText('隱藏邀請碼'));
  expect(screen.queryByText('0000-1111-2222-3333-4444')).toBeNull();
});
it('requires confirmation before reserving the quoted template budget', async () => {
  mount(<PilotShop id="company" />, {
    pilot: {
      ...pilot,
      survey: {
        ...pilot.survey,
        status: 'draft',
        tracked: false,
        quick: true,
        couponUntil: '2027-04-25T12:00:00Z',
      },
    },
    walletBalance: 80,
    sufficient: true,
    requiredAmount: 55,
  });
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: {} });
  const launch = await screen.findByText('確認封閉上架');
  expect(launch.hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(launch);
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/promotions/pilot/pilot/launch', { surveyId: 'survey', budget: 55 }),
  );
});
it('inspects with Enter and resets the ticket without redeeming it', async () => {
  mount(<Merchant id="company" />, {
    total: { issued: 0, redeemed: 0, visitors: 0, fresh: 0, known: 0, cost: 0 },
    surveys: [],
    stores: [],
  });
  const post = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { title: '測試券' } });
  const input = screen.getByLabelText('顧客券碼');
  fireEvent.change(input, { target: { value: 'qw-aaaaaaaaaaaaaaaaaaaa' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('測試券');
  expect(screen.getByText('確認核銷').hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByText('清除並換下一張'));
  expect(screen.queryByText('確認核銷')).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});
