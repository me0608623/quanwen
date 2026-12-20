import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import AdminAppealsPage from './page';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('keeps the payment pending after approval until the wallet confirms the credit', async () => {
  const item = {
    id: 'a1', responseId: 'r1', status: 'pending', surveyTitle: '測試問卷', rewardMode: 'fixed',
    rewardPoints: 80, reason: '填答內容符合題意', createdAt: '2026-12-19T00:00:00Z',
    qualityScore: 45, llmScore: 40, llmEvidence: ['Q1 [已遮蔽]'], suspiciousFlags: ['人工複核：原始退件理由'],
  };
  let approved = false;
  vi.mocked(api.get).mockImplementation(async url => ({
    data: url.endsWith('approved') ? [{ ...item, status: 'approved', rewardStatus: 'pending', resolvedAt: item.createdAt }]
      : approved ? [] : [item],
  }));
  vi.mocked(api.post).mockImplementation(async () => {
    approved = true;
    return { data: { message: '申訴已通過，80 問幣待入帳。', rewardStatus: 'pending' } };
  });
  render(<QueryClientProvider client={new QueryClient()}><AdminAppealsPage /></QueryClientProvider>);
  expect(await screen.findByText(/原始退件理由/)).toBeTruthy();
  fireEvent.click(screen.getByText('通過並補發 80 問幣'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '經複核符合題意' } });
  fireEvent.click(screen.getByText('確認'));
  expect(await screen.findByText(/申訴已通過，80 問幣待入帳/)).toBeTruthy();
  expect(api.post).toHaveBeenCalledExactlyOnceWith('/admin/appeals/a1/approve', { adminNote: '經複核符合題意' });
  fireEvent.click(screen.getByRole('button', { name: '已通過' }));
  expect((await screen.findByRole('link', { name: /前往補發清單/ })).getAttribute('href')).toBe('/admin/responses');
  expect(screen.queryByText(/問幣已入帳/)).toBeNull();
});
