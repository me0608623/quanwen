import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { LinePanel } from './line';
import { LeadOffer } from './leads';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/hooks/use-auth', () => ({ useMe: () => ({ data: { id: 'member' } }) }));
afterEach(() => vi.resetAllMocks());
const mount = (el: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
const topics = { tasks: false, reward: false, match: false, coupon: false };
it('keeps LINE off when official account is not configured', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: { available: false, linked: false, topics } });
  mount(<LinePanel />);
  await screen.findByText('尚未開通');
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes).toHaveLength(4);
  boxes.forEach((box) => expect(box.matches(':disabled')).toBe(true));
  expect(screen.queryByText('開始綁定 LINE')).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});
it('confirms a LINE challenge with only the chosen topics', async () => {
  vi.mocked(api.get).mockResolvedValue({
    data: { available: true, linked: false, topics, account: '@preview' },
  });
  vi.mocked(api.post).mockResolvedValue({ data: { url: 'https://example.invalid', message: 'qa' } });
  mount(<LinePanel />);
  fireEvent.click(await screen.findByLabelText('問幣入帳'));
  fireEvent.click(screen.getByText('開始綁定 LINE'));
  fireEvent.change(await screen.findByLabelText('LINE 驗證碼'), { target: { value: '012345' } });
  fireEvent.click(screen.getByText('確認綁定並儲存'));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/growth/line/confirm', {
      pin: '012345',
      topics: { ...topics, reward: true },
    }),
  );
});
it('requires separate consent to share contact details with the named enterprise', async () => {
  const offer = { name: '店家', enterprise: 'e', version: 1, purpose: '聯絡', eligible: true, consent: null };
  vi.mocked(api.get).mockResolvedValue({ data: { offer } });
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  mount(<LeadOffer survey="s" />);
  const send = await screen.findByText('同意並提供聯絡方式');
  const box = screen.getByRole('checkbox');
  expect((box as HTMLInputElement).checked).toBe(false);
  fireEvent.change(screen.getByLabelText('電子郵件或手機號碼'), { target: { value: 'qa@example.invalid' } });
  expect((send as HTMLButtonElement).disabled).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(box);
  fireEvent.click(send);
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith('/growth/offers/s', {
      name: '店家',
      enterprise: 'e',
      version: 1,
      consent: true,
      contact: 'qa@example.invalid',
    }),
  );
});
