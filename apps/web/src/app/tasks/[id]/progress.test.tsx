import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SurveyFillPage from './page';

const { details, submit } = vi.hoisted(() => ({ details: vi.fn(), submit: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'example' }), useRouter: () => ({}) }));
vi.mock('@/hooks/use-responses', () => ({ usePublicSurvey: details, useSubmitResponse: () => ({ mutateAsync: submit }) }));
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
    expect(screen.getByRole('progressbar', { name: '目前可見題目的填答進度' })
      .getAttribute('aria-valuenow')).toBe(complete ? '1' : '0');
    expect(screen.getByText(complete ? '全數已填，尚未送出' : '還有 1 題必答')).toBeTruthy();
    expect(header.getByRole('progressbar', { name: '填答進度' })
      .getAttribute('aria-valuenow')).toBe(complete ? '100' : '0');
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
  expect(screen.getByText('完成一半，還有 1 題必答')).toBeTruthy();
  expect(within(resumed.container.querySelector('header')!).getByText('50%')).toBeTruthy();
  fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '' } });
  await screen.findByText('0/2');
  expect(screen.getByText('還有 2 題必答')).toBeTruthy();
  expect(sessionStorage.getItem('qw_fill_v1:progress-resume')).toBeNull();
});

it.each([
  { result: {}, heading: '填答已送出！', showReward: true },
  { result: { flagged: true }, heading: '填答已記錄', showReward: false },
  { result: { alreadySubmitted: true }, heading: '您已填過此問卷', showReward: false },
])('only explains the conditional reward on a new unflagged submission ($heading)', async ({ result, heading, showReward }) => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  details.mockReturnValue({ data: {
    id: 'receipt', title: '問卷', rewardPoints: 30,
    questions: [{ id: 'q', type: 'text', title: '建議', sortOrder: 0, isRequired: true, options: [] }],
  } });
  submit.mockResolvedValue(result);
  render(<SurveyFillPage />);
  fireEvent.input(screen.getByRole('textbox'), { target: { value: '意見' } });
  expect(screen.queryByText('本次問卷獎勵')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '送出填答' }));
  await screen.findByRole('heading', { name: heading });
  expect(Boolean(document.querySelector('.qw-seal'))).toBe(showReward);
  expect(Boolean(screen.queryByText('本次問卷獎勵'))).toBe(showReward);
  expect(Boolean(screen.queryByText('通過審核後才會發放，實際入帳以錢包為準。'))).toBe(showReward);
});

it('shows the introduction on entry from a scrolled list and leaves the respondent in place afterwards', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('scrollY', 720);
  const scroll = vi.fn();
  vi.stubGlobal('scrollTo', scroll);
  details.mockReturnValue({ isLoading: true });
  const { rerender } = render(<SurveyFillPage />);
  expect(scroll).not.toHaveBeenCalled();
  const survey = { id: 'entry', title: '問卷', rewardPoints: 0,
    questions: [{ id: 'q', type: 'text', title: '建議', sortOrder: 0, isRequired: true, options: [] }] };
  details.mockReturnValue({ data: survey });
  rerender(<SurveyFillPage />);
  expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
  fireEvent.input(screen.getByRole('textbox'), { target: { value: '意見' } });
  details.mockReturnValue({ data: { ...survey } });
  rerender(<SurveyFillPage />);
  expect(scroll).toHaveBeenCalledTimes(1);
});
