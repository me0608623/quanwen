import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppealStatus } from './appeal-status';

afterEach(cleanup);

const response = {
  responseId: 'r1', surveyId: 's1', surveyTitle: '測試', rewardPoints: 80,
  status: 'rejected', suspiciousFlags: ['人工複核：未依題意填答'],
};
const appeal = {
  id: 'a1', responseId: 'r1', reason: '依照真實經驗填答', createdAt: '2026-12-19T00:00:00Z',
};

it('人工退件沒有 AI 評分也能申訴，申訴狀態未確認前不可重送', () => {
  const send = vi.fn();
  const props = { response, onAppeal: send };
  const view = render(<AppealStatus {...props} ready={false} />);
  expect(screen.queryByText('我要申訴')).toBeNull();
  view.rerender(<AppealStatus {...props} ready />);
  expect(screen.getByText(/未依題意填答/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '我要申訴' }));
  expect(send).toHaveBeenCalledOnce();
  view.rerender(<AppealStatus {...props} appeal={{ ...appeal, status: 'pending' }} ready />);
  expect(screen.getByText('申訴處理中')).toBeTruthy();
  expect(screen.queryByText('我要申訴')).toBeNull();
});

it.each(['approved', 'dismissed'] as const)('顯示最終決定、複核說明與實際補發狀態 %s', status => {
  const approved = status === 'approved';
  render(<AppealStatus response={approved ? { ...response, status: 'rewarded', rewardStatus: 'pending' } : response}
    appeal={{ ...appeal, status, adminNote: '已確認填答情況', resolvedAt: '2026-12-19T00:05:00Z' }}
    ready onAppeal={vi.fn()} />);
  expect(screen.getByText(approved ? '申訴已通過' : '申訴已駁回')).toBeTruthy();
  expect(screen.getByText(/已確認填答情況/)).toBeTruthy();
  expect(!!screen.queryByText(/已列入補發清單/)).toBe(approved);
  expect(!!screen.queryByText(/未依題意填答/)).toBe(!approved);
  expect(screen.queryByText('我要申訴')).toBeNull();
});
