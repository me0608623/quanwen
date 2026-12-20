import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SurveyFillPage from './page';

const { details } = vi.hoisted(() => ({ details: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'example' }), useRouter: () => ({}) }));
vi.mock('@/hooks/use-responses', () => ({ usePublicSurvey: details, useSubmitResponse: () => ({}) }));
vi.mock('@/components/promotions/promotion-card', () => ({ PromotionSlot: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each(['ranking', 'matrix', 'multi-matrix'])('keeps header and mobile progress in sync for a required %s', async kind => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  const ranking = kind === 'ranking';
  const question = {
    id: 'q', title: '測試題', sortOrder: 0, isRequired: true,
    type: ranking ? 'multiple_choice' : 'matrix',
    options: ranking ? ['甲', '乙'].map((label, sortOrder) => ({ id: 'opt-' + sortOrder, label, sortOrder })) : [],
    config: ranking ? { variant: 'ranking' } : {
      matrix: { rows: ['服務', '餐點'], columns: ['好', '普通'], multiple: kind === 'multi-matrix' },
    },
  };
  details.mockReturnValue({ data: { title: '測試問卷', questions: [question], rewardPoints: 0 } });
  const { container } = render(<SurveyFillPage />);
  const header = within(container.querySelector('header')!);
  const progress = async (complete: boolean) => {
    await screen.findByText(complete ? '1/1' : '0/1');
    expect(header.getByText(complete ? '100%' : '0%')).toBeTruthy();
  };
  await progress(false);
  const choose = (row: number) => {
    if (ranking) fireEvent.click(screen.getByRole('button', { name: row ? '乙' : '甲' }));
    else {
      const type = kind === 'matrix' ? 'radio' : 'checkbox';
      fireEvent.click(container.querySelectorAll('input[type=' + type + ']')[row * 2]);
    }
  };
  choose(0);
  await progress(false);
  choose(1);
  await progress(true);
  if (ranking) fireEvent.click(screen.getByRole('button', { name: '取消排名乙' }));
  if (kind === 'multi-matrix') choose(1);
  if (kind !== 'matrix') await progress(false);
});
