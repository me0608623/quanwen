import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SurveyFillPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'example' }), useRouter: () => ({}) }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/promotions/promotion-card', () => ({ PromotionSlot: () => <p>完成頁推廣</p> }));
vi.mock('@/components/survey-glass/sidebar-nav', () => ({ SidebarNav: () => null }));
vi.mock('@/components/survey-editor/SurveyRendererSurveyJS', () => ({
  SurveyRendererSurveyJS: ({ onSubmit }: { onSubmit: (answers: unknown[]) => Promise<void> }) =>
    <button onClick={() => onSubmit([{ questionId: 'q', textAnswer: '測試' }]).catch(() => {})}>送出填答</button>,
}));

afterEach(() => {
  localStorage.removeItem('qw:reward-review:example');
  vi.resetAllMocks();
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const survey = {
    id: 'example', title: '問卷', questions: [{ id: 'q' }], rewardPoints: 10, alreadySubmitted: false,
    startToken: 'test-start', thankYouMessage: '本次感謝訊息', thankYouRedirectUrl: 'https://example.test/thanks',
  };
  vi.mocked(api.get).mockResolvedValue({ data: survey });
  const open = () => render(<QueryClientProvider client={client}><SurveyFillPage /></QueryClientProvider>);
  return { client, open };
}

it('shows an already answered notice without new reward or promotion after a duplicate', async () => {
  const { client, open } = setup();
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } });
  const form = open();
  fireEvent.click(await screen.findByText('送出填答'));
  expect(await screen.findByRole('heading', { name: '您已填過此問卷' })).toBeTruthy();
  expect(screen.queryByText(/獎勵將在審核後/)).toBeNull();
  expect(screen.queryByText('前往轉盤')).toBeNull();
  expect(screen.queryByText('本次感謝訊息')).toBeNull();
  expect(screen.queryByText('前往指定頁面')).toBeNull();
  expect(screen.queryByText('完成頁推廣')).toBeNull();
  form.unmount();
  client.clear();
});

it('does not reopen an unanswered cached copy after HTTP 409', async () => {
  const { client, open } = setup();
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } });
  const first = open();
  fireEvent.click(await screen.findByText('送出填答'));
  await screen.findByRole('heading', { name: /填答已送出|您已填過/ });
  first.unmount();
  const reopened = open();
  expect(screen.queryByText('送出填答')).toBeNull();
  expect(await screen.findByText('您已填過此問卷')).toBeTruthy();
  reopened.unmount();
  client.clear();
});

it('ignores a delayed duplicate when a new session has loaded the same survey', async () => {
  const { client, open } = setup();
  let reject!: (error: Error) => void;
  vi.mocked(api.post).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const form = open();
  fireEvent.click(await screen.findByText('送出填答'));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  form.unmount();
  client.clear();
  const key = ['tasks', 'example'];
  const fresh = { alreadySubmitted: false, startToken: 'fresh' };
  client.setQueryData(key, fresh);
  await act(async () => { reject(Object.assign(new Error('duplicate'), { response: { status: 409 } })); });
  expect(client.getQueryData(key)).toEqual(fresh);
  client.clear();
});

it('keeps a failed attempt editable and shows the thank-you content on a successful retry', async () => {
  const { client, open } = setup();
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 422, data: { message: '請確認答案' } } })
    .mockResolvedValueOnce({ data: { responseId: 'receipt', flagged: false, message: '已收到' } });
  const form = open();
  fireEvent.click(await screen.findByText('送出填答'));
  await screen.findByText('請確認答案');
  fireEvent.click(screen.getByText('送出填答'));
  await screen.findByText('填答已送出！');
  expect(screen.getByText('本次感謝訊息')).toBeTruthy();
  expect(screen.getByText('前往轉盤')).toBeTruthy();
  expect(api.post).toHaveBeenCalledTimes(2);
  form.unmount();
  client.clear();
});

it('reconciles a lost receipt on manual retry without posting a second response', async () => {
  const { client, open } = setup();
  vi.mocked(api.post).mockRejectedValueOnce(new Error('offline'));
  const form = open();
  fireEvent.click(await screen.findByText('送出填答'));
  await screen.findByText(/尚未確認是否收件/);
  vi.mocked(api.get).mockResolvedValueOnce({ data: { alreadySubmitted: true } });
  fireEvent.click(screen.getByText('送出填答'));
  await screen.findByRole('heading', { name: '您已填過此問卷' });
  expect(screen.queryByText('前往轉盤')).toBeNull();
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(['tasks', 'example'])).toMatchObject({ alreadySubmitted: true });
  form.unmount();
  client.clear();
});

it.each([200, 409])('keeps a new revision editable after a late HTTP %i on the same page', async status => {
  const { client, open } = setup();
  let complete!: () => void;
  vi.mocked(api.post).mockReturnValueOnce(new Promise((resolve, reject) => {
    complete = () => status === 409 ? reject({ response: { status } }) : resolve({ data: { responseId: 'receipt', flagged: false } });
  }));
  const form = open();
  fireEvent.click(await screen.findByText('送出填答'));
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  const key = ['tasks', 'example'];
  const previous = screen.getByText('送出填答');
  act(() => { client.setQueryData(key, { ...client.getQueryData<object>(key), recoveryId: 'new' }); });
  await waitFor(() => expect(screen.getByText('送出填答')).not.toBe(previous));
  await act(async () => { complete(); });
  expect(screen.getByText('送出填答')).toBeTruthy();
  expect(client.getQueryData(key)).toMatchObject({ recoveryId: 'new', alreadySubmitted: false });
  form.unmount();
  client.clear();
});
