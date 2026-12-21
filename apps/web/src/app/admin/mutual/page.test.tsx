import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AdminMutualPage from './page';

const cancel = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-admin', () => ({
  useAdminMutualPairs: () => ({ data: [{
    id: 'test-pair', status: 'waiting', createdAt: '2026-01-01T00:00:00Z',
    a: { displayName: '測試者', email: 'test@example.test', surveyTitle: '測試問卷' }, b: null,
  }] }),
  useForceCancelMutualPair: () => ({ mutateAsync: cancel }),
  useAdminMatchMutualNow: () => ({}),
}));

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  { cancelled: false, message: '配對已結束，本次未變更' },
  { cancelled: true, message: '配對已取消' },
])('管理員取消後顯示實際結果 $message', async result => {
  vi.spyOn(window, 'prompt').mockReturnValue('管理員介入');
  cancel.mockResolvedValueOnce(result);
  render(<AdminMutualPage />);
  fireEvent.click(screen.getByRole('button', { name: '強制取消' }));
  expect((await screen.findByRole('status')).textContent).toBe(result.message);
});
