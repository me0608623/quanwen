import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { it, expect, vi, afterEach } from 'vitest';
import { api } from '@/lib/api';
import { StagePayments } from './stage-payments';
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/preview-origin', () => ({ previewOrigin: window.location.origin }));
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StagePayments id="enterprise" />
    </QueryClientProvider>,
  );
it('requires confirmation, identifies the exact order and stops a second refund', async () => {
  const row = { ref: 'QA1', amount: 250, status: 'success', createdAt: new Date().toISOString() };
  vi.mocked(api.get)
    .mockResolvedValueOnce({ data: [row] })
    .mockResolvedValue({ data: [{ ...row, refund: 'success' }] });
  vi.mocked(api.post).mockResolvedValue({ data: { ok: true } });
  show();
  fireEvent.click(await screen.findByText('申請退款'));
  fireEvent.click(screen.getByText('取消'));
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('申請退款'));
  fireEvent.click(screen.getByText('確認全額退款'));
  await screen.findByText('250 問幣 · 已退款');
  expect(api.post).toHaveBeenCalledWith('/wallet/stage/QA1/refund');
  expect(screen.queryByText('申請退款')).toBeNull();
});
it('does not send checkout fields to an unexpected payment site', async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [] });
  vi.mocked(api.post).mockResolvedValue({ data: { url: 'https://example.invalid', fields: {} } });
  const sent = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
  show();
  const go = screen.getByText('前往綠界測試') as HTMLButtonElement;
  await waitFor(() => expect(go.disabled).toBe(false));
  const input = screen.getByLabelText('儲值問幣數');
  fireEvent.change(input, { target: { value: '10001' } });
  expect(go.disabled).toBe(true);
  fireEvent.change(input, { target: { value: '100' } });
  fireEvent.click(go);
  await screen.findByRole('alert');
  expect(sent).not.toHaveBeenCalled();
});
