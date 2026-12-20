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

it('updates the header and mobile bar on same-page resume before the next edit', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  const survey = {
    id: 'progress-resume', recoveryId: 'revision-1', title: '續答進度', rewardPoints: 0,
    questions: ['建議', '原因'].map((title, sortOrder) => ({
      id: 'q' + sortOrder, type: 'text', title, sortOrder, isRequired: true, options: [],
    })),
  };
  details.mockReturnValue({ data: survey });
  const first = render(<SurveyFillPage />);
  fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '加入夜間模式' } });
  await screen.findByText('1/2');
  first.unmount();
  const resumed = render(<SurveyFillPage />);
  fireEvent.click(await screen.findByRole('button', { name: '繼續填答' }));
  expect(screen.getByDisplayValue('加入夜間模式')).toBeTruthy();
  await screen.findByText('1/2');
  expect(within(resumed.container.querySelector('header')!).getByText('50%')).toBeTruthy();
  fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '' } });
  await screen.findByText('0/2');
  expect(sessionStorage.getItem('qw_fill_v1:progress-resume')).toBeNull();
});
