import { Profiler } from 'react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SurveyDetailPage from '../[id]/page';
import NewSurveyPage from './page';

const { push, prepareSave, saved } = vi.hoisted(() => ({
  push: vi.fn(), prepareSave: vi.fn(async () => ({})), saved: vi.fn(),
}));
const router = { push, replace: vi.fn(), back: vi.fn() };
const searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => router, useParams: () => ({ id: 'created' }), useSearchParams: () => searchParams,
}));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
vi.mock('@/hooks/use-editor-recovery', () => ({
  useEditorRecovery: () => ({ prepareSave, saved, failed: vi.fn() }),
}));
vi.mock('@/components/survey-editor/survey-preview-player', () => ({ SurveyPreviewPlayer: () => null }));

afterEach(() => {
  searchParams.delete('edit');
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function openSurvey(mode: 'mutual' | 'external') {
  vi.mocked(api.get).mockResolvedValue({ data: null });
  vi.mocked(api.post).mockImplementation(async url => ({
    data: url === '/surveys/pricing-advice'
      ? { totalSeconds: 60, suggestedRange: { economical: 5, fair: 10, fast: 15 } }
      : { id: 'created' },
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><NewSurveyPage /></QueryClientProvider>);
  fireEvent.click(screen.getByText(mode === 'mutual' ? '互惠（兩人互填）' : '外部問卷連結'));
  return screen.getByLabelText(mode === 'mutual' ? '外部問卷連結' : '外部問卷網址');
}

function mockPricingAndPublish() {
  vi.mocked(api.post).mockImplementation(async url => ({
    data: url === '/surveys/pricing-advice'
      ? { totalSeconds: 60, suggestedRange: { economical: 5, fair: 10, fast: 15 } }
      : {},
  }));
}

async function save() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存草稿' })); });
}

it('saves a mutual external link without validating or sending the blank starter question', async () => {
  const input = openSurvey('mutual');
  fireEvent.change(input, { target: { value: 'https://example.test/form' } });
  await save();
  expect(api.post).toHaveBeenCalledWith('/surveys', expect.objectContaining({
    type: 'mutual', externalUrl: 'https://example.test/form', questions: [], estimatedMinutes: undefined,
  }));
  expect(saved).toHaveBeenCalledOnce();
  expect(push).toHaveBeenCalledWith('/dashboard/surveys/created');
});

it('does not consume a draft if the required external link is missing', async () => {
  openSurvey('external');
  await save();
  expect(prepareSave).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});

it('keeps the internal questions when the author cancels an external save and removes the link', async () => {
  const input = openSurvey('mutual');
  fireEvent.change(screen.getByPlaceholderText('題目文字'), { target: { value: '目前的題目' } });
  fireEvent.change(input, { target: { value: 'https://example.test/form' } });
  expect(screen.queryByPlaceholderText('題目文字')).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await save();
  expect(confirm).toHaveBeenCalledOnce();
  expect(prepareSave).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '' } });
  expect(screen.getByDisplayValue('目前的題目')).toBeTruthy();
  await save();
  expect(prepareSave).not.toHaveBeenCalled(); // Internal choices still need labels.
});

it('accepts a valid standard link and retains its external duration', async () => {
  const input = openSurvey('external');
  fireEvent.change(input, { target: { value: 'https://example.test/form' } });
  fireEvent.change(screen.getByLabelText('預估填寫分鐘'), { target: { value: '15' } });
  await save();
  expect(api.post).toHaveBeenCalledWith('/surveys', expect.objectContaining({
    type: 'standard', externalUrl: 'https://example.test/form', estimatedMinutes: 15, questions: [],
  }));
});

it('keeps a malformed mutual link editable without saving', async () => {
  const input = openSurvey('mutual');
  fireEvent.change(input, { target: { value: 'https://' } });
  await save();
  expect(screen.getByText(/請輸入有效的外部問卷網址/)).toBeTruthy();
  expect(prepareSave).not.toHaveBeenCalled();
});

it.each(['mutual', 'standard'])('can confirm publishing an external %s draft with no internal questions', async type => {
  const draft = {
    id: 'created', status: 'draft', title: '連結問卷', updatedAt: '2026-01-01T00:00:00.000Z', type, externalUrl: 'https://example.test/form',
    questions: [], rewardPoints: 0, targetCount: 100, rewardMode: 'fixed',
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: '發布' }));
  const confirm = await screen.findByRole('button', { name: '確認發布' });
  expect((confirm as HTMLButtonElement).disabled).toBe(false);
  await act(async () => { fireEvent.click(confirm); });
  expect(api.post).toHaveBeenCalledWith('/surveys/created/publish', { editorRevision: draft.updatedAt });
});

it.each(['cancel', 'backdrop', 'unmount', 'confirm'])('honours %s while saving the lottery notice before publishing', async action => {
  const draft = {
    id: 'created', status: 'draft', title: '抽獎問卷', updatedAt: '2026-01-01T00:00:00.000Z', type: 'standard', externalUrl: 'https://example.test/form',
    questions: [], rewardPoints: 0, targetCount: 100, rewardMode: 'lottery', lotteryPrize: '禮券',
  };
  let finishSave!: () => void;
  const pending = new Promise<void>(resolve => { finishSave = resolve; });
  saved.mockReturnValue(true);
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  vi.mocked(api.patch).mockImplementation(async (_, changes) => {
    await pending;
    return { data: { ...draft, ...(typeof changes === 'object' && changes), updatedAt: '2026-01-01T00:01:00.000Z' } };
  });
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByRole('button', { name: '發布' }));
    fireEvent.click(await screen.findByRole('button', { name: '一鍵補上抽獎說明' }));
    fireEvent.click(screen.getByRole('button', { name: '儲存並發布' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    if (action === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消' }));
    if (action === 'backdrop') fireEvent.click(screen.getByText('確認發布問卷').parentElement!.parentElement!);
    if (action === 'unmount') view.unmount();
    await act(async () => { finishSave(); });
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.post).mock.calls.filter(([url]) => url === '/surveys/created/publish'))
      .toHaveLength(action === 'confirm' ? 1 : 0);
    if (action === 'confirm') {
      expect(api.post).toHaveBeenCalledWith('/surveys/created/publish', { editorRevision: '2026-01-01T00:01:00.000Z' });
    }
  } finally {
    finishSave();
    view.unmount();
    client.clear();
  }
});

it.each([
  { mode: 'fixed', failure: 'offline', cachedAmount: 0 },
  { mode: 'fixed', failure: 'offline', cachedAmount: 55 },
  { mode: 'fixed', failure: 'zero', cachedAmount: 0 },
  { mode: 'lottery', failure: 'offline', cachedAmount: 0 },
])('requires a fresh paid budget for $mode after $failure with $cachedAmount cached', async ({ mode, failure, cachedAmount }) => {
  const draft = {
    id: 'created', status: 'draft', type: 'standard', title: '獎勵問卷', updatedAt: '2026-01-01T00:00:00.000Z', targetCount: 10,
    questions: [{ type: 'text', title: '有何建議？', sortOrder: 0, isRequired: true }],
    rewardMode: mode, rewardPoints: mode === 'fixed' ? 10 : 0,
    ...(mode === 'lottery' && { lotteryCoinAmount: 50, lotteryWinnerCount: 2, description: '抽獎說明' }),
  };
  const budget = { requiredAmount: mode === 'fixed' ? 110 : 100, sufficient: true, walletBalance: 500 };
  let restored = false;
  vi.mocked(api.get).mockImplementation(async url => {
    if (url === '/surveys/created') return { data: draft };
    if (url !== '/surveys/created/budget-check') return { data: null };
    if (!restored && failure === 'offline') throw new Error('unavailable');
    return { data: restored ? budget : { ...budget, requiredAmount: 0 } };
  });
  mockPricingAndPublish();
  const published = () => vi.mocked(api.post).mock.calls.filter(([url]) => url === '/surveys/created/publish');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['surveys', 'created', 'budget-check'], { ...budget, requiredAmount: cachedAmount });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    const open = await screen.findByRole('button', { name: '發布' });
    await act(async () => { fireEvent.click(open); });
    expect(api.get).toHaveBeenCalledWith('/surveys/created/budget-check');
    const unintended = screen.queryByRole('button', { name: '確認發布' });
    if (unintended) await act(async () => { fireEvent.click(unintended); });
    expect(published()).toHaveLength(0);
    expect(screen.queryByText('確認發布問卷')).toBeNull();
    expect(screen.getByText(/無法確認最新預算/)).toBeTruthy();

    restored = true;
    fireEvent.click(open);
    const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: '確認發布' });
    expect(screen.getByText('實際鎖定預算')).toBeTruthy();
    if (mode === 'fixed') {
      expect(confirm.disabled).toBe(true);
      fireEvent.click(screen.getByRole('checkbox', { name: /我已確認每份獎勵/ }));
    }
    expect(confirm.disabled).toBe(false);
    await act(async () => { fireEvent.click(confirm); });
    expect(published()).toHaveLength(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each([
  { timing: 'during', field: '每份獎勵（問幣）', initialReward: 0 },
  { timing: 'after', field: '目標收集份數', initialReward: 10 },
])('discards the quote when editing $field $timing the budget check', async ({ timing, field, initialReward }) => {
  let draft = {
    id: 'created', status: 'draft', type: 'standard', title: '獎勵試算', targetCount: 10, updatedAt: '2026-01-01T00:00:00.000Z',
    questions: [{ type: 'text', title: '有何建議？', sortOrder: 0, isRequired: true }],
    rewardMode: 'fixed', rewardPoints: initialReward,
  };
  const quote = { requiredAmount: initialReward ? 110 : 0, sufficient: true, walletBalance: 500 };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  saved.mockReturnValue(true);
  vi.mocked(api.get).mockImplementation(async url => {
    if (url === '/surveys/created') return { data: draft };
    if (url !== '/surveys/created/budget-check') return { data: null };
    await pending;
    const updated = draft.rewardPoints === 20 || draft.targetCount === 20;
    return { data: updated ? { ...quote, requiredAmount: 220 } : quote };
  });
  vi.mocked(api.patch).mockImplementation(async (_, changes) => {
    draft = { ...draft, ...(typeof changes === 'object' && changes), updatedAt: '2026-01-01T00:01:00.000Z' };
    return { data: draft };
  });
  mockPricingAndPublish();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['surveys', 'created', 'budget-check'], quote);
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByRole('button', { name: '獎勵' }));
    const input = screen.getByLabelText(field) as HTMLInputElement;
    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/surveys/created/budget-check'));
    if (timing === 'after') {
      release();
      await screen.findByText('確認發布問卷');
    }
    fireEvent.change(input, { target: { value: '20' } });
    await act(async () => { release(); });
    if (timing === 'during') expect(screen.getByText(/試算期間問卷已變更/)).toBeTruthy();
    expect(input.value).toBe('20');
    expect(screen.queryByText('確認發布問卷')).toBeNull();
    expect(api.patch).not.toHaveBeenCalled();
    expect(vi.mocked(api.post).mock.calls.some(([url]) => url === '/surveys/created/publish')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: '確認發布' });
    expect(api.patch).toHaveBeenCalledOnce();
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /我已確認每份獎勵.*實際鎖定 220 問幣/ }));
    await act(async () => { fireEvent.click(confirm); });
    expect(api.post).toHaveBeenCalledWith('/surveys/created/publish', { editorRevision: draft.updatedAt });
  } finally {
    release();
    view.unmount();
    client.clear();
  }
});

it.each(['background', 'confirm', 'unchanged', 'offline', 'failed', 'conflict'])('checks the remote draft revision on %s', async timing => {
  const wasOnline = onlineManager.isOnline();
  let failRefresh = false;
  let draft = {
    id: 'created', status: 'draft', type: 'standard', title: '兩分頁試算', targetCount: 10,
    updatedAt: '2026-01-01T00:00:00.000Z', rewardMode: 'fixed', rewardPoints: 10,
    questions: [{ type: 'text', title: '有何建議？', sortOrder: 0, isRequired: true }],
  };
  vi.mocked(api.get).mockImplementation(async url => {
    if (url === '/surveys/created' && failRefresh) throw new Error('unavailable');
    if (url === '/surveys/created') return { data: draft };
    if (url === '/surveys/created/budget-check') {
      return { data: { requiredAmount: draft.targetCount * 11, sufficient: true, walletBalance: 500 } };
    }
    return { data: null };
  });
  mockPricingAndPublish();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  const published = () => vi.mocked(api.post).mock.calls.filter(([url]) => url === '/surveys/created/publish');
  try {
    fireEvent.click(await screen.findByRole('button', { name: '發布' }));
    const confirm = await screen.findByRole<HTMLButtonElement>('button', { name: '確認發布' });
    fireEvent.click(screen.getByRole('checkbox', { name: /我已確認每份獎勵.*實際鎖定 110 問幣/ }));
    expect(confirm.disabled).toBe(false);
    if (timing === 'offline' || timing === 'failed') {
      if (timing === 'offline') onlineManager.setOnline(false);
      else failRefresh = true;
      await act(async () => { fireEvent.click(confirm); });
      expect(screen.getByText(/目前離線|無法確認最新問卷/)).toBeTruthy();
      await act(async () => { onlineManager.setOnline(true); });
      expect(published()).toHaveLength(0);
      return;
    }
    const editInOtherTab = () => {
      draft = { ...draft, updatedAt: '2026-01-01T00:01:00.000Z', targetCount: 20 };
    };
    if (timing === 'conflict') {
      vi.mocked(api.post).mockImplementationOnce(async () => {
        editInOtherTab();
        throw { response: { status: 409, data: { message: '問卷已更新，請重新確認內容與預算後再發布' } } };
      });
    } else if (timing !== 'unchanged') editInOtherTab();
    if (timing === 'background' || timing === 'unchanged') {
      await act(async () => { await client.refetchQueries({ queryKey: ['surveys', 'created'], exact: true }); });
    }
    if (timing !== 'background') await act(async () => { fireEvent.click(confirm); });
    if (timing === 'unchanged') {
      expect(published()).toEqual([['/surveys/created/publish', { editorRevision: draft.updatedAt }]]);
      return;
    }
    if (timing === 'conflict') {
      expect(published()).toEqual([['/surveys/created/publish', { editorRevision: '2026-01-01T00:00:00.000Z' }]]);
      expect(screen.getByText(/問卷已更新，請重新確認/)).toBeTruthy();
    } else expect(published()).toHaveLength(0);
    await waitFor(() => expect(screen.queryByText('確認發布問卷')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '發布' }));
    const retry = await screen.findByRole<HTMLButtonElement>('button', { name: '確認發布' });
    expect(retry.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /我已確認每份獎勵.*實際鎖定 220 問幣/ }));
    await act(async () => { fireEvent.click(retry); });
    expect(published()).toHaveLength(timing === 'conflict' ? 2 : 1);
    expect(published().at(-1)).toEqual(['/surveys/created/publish', { editorRevision: draft.updatedAt }]);
  } finally {
    view.unmount();
    onlineManager.setOnline(wasOnline);
    client.clear();
  }
});

it.each(['published', 'delayed', 'read failure', 'still draft'])('rechecks a lost publish response when the survey is %s', async outcome => {
  const draft = {
    id: 'created', status: 'draft', title: '發布回應測試', type: 'standard', externalUrl: 'https://example.test/form',
    updatedAt: '2026-01-01T00:00:00.000Z', questions: [], rewardPoints: 0, targetCount: 100, rewardMode: 'fixed',
  };
  let submitted = false;
  let checks = 0;
  vi.mocked(api.get).mockImplementation(async url => {
    if (url !== '/surveys/created') return { data: null };
    if (!submitted) return { data: draft };
    checks++;
    if (outcome === 'read failure' && checks === 1) throw new Error('network unavailable');
    const published = outcome === 'published' || (checks > 1 && outcome !== 'still draft');
    return { data: published ? { ...draft, status: 'published' } : draft };
  });
  vi.mocked(api.post).mockImplementation(async () => {
    submitted = true;
    if (outcome === 'delayed') throw { response: { status: 504 } };
    if (outcome === 'read failure') throw { code: 'ERR_NETWORK' };
    if (outcome === 'still draft') throw { response: { status: 500 } };
    throw { code: 'ECONNABORTED' };
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['wallet'], {});
  client.setQueryData(['surveys', 'mine'], []);
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByRole('button', { name: '發布' }));
    const confirm = await screen.findByRole('button', { name: '確認發布' });
    await act(async () => { fireEvent.click(confirm); });
    expect(checks).toBe(1);
    expect(screen.queryByText('確認發布問卷')).toBeNull();
    expect(screen.queryByText(/發布問卷失敗/)).toBeNull();
    if (outcome !== 'published') {
      const check = await screen.findByRole('button', { name: '查詢發布狀態' });
      expect(screen.queryByRole('button', { name: '發布' })).toBeNull();
      await act(async () => { fireEvent.click(check); });
      expect(checks).toBe(2);
    }
    if (outcome === 'still draft') {
      await screen.findByRole('button', { name: '發布' });
      expect(router.replace).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/dashboard/surveys/created/stats'));
      expect(client.getQueryState(['wallet'])?.isInvalidated).toBe(true);
      expect(client.getQueryState(['surveys', 'mine'])?.isInvalidated).toBe(true);
    }
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/surveys/created/publish', { editorRevision: draft.updatedAt });
  } finally {
    view.unmount();
    client.clear();
  }
});

function openPublishedInfo() {
  searchParams.set('edit', '1');
  let survey = {
    id: 'created', title: '活動問卷', description: '原說明', status: 'published', type: 'standard',
    questions: [], externalUrl: 'https://example.test/form', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? survey : null }));
  vi.mocked(api.patch).mockImplementation(async (_, changes) => {
    survey = { ...survey, ...(typeof changes === 'object' && changes) };
    return { data: survey };
  });
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  return { client, view, survey };
}

it.each([
  ['下架/暫停問卷', '確認下架', 'pause'],
  ['結案問卷', '確認結案', 'close'],
])('protects unsaved published info before %s', async (action, confirm, path) => {
  const { client, view } = openPublishedInfo();
  try {
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: action });
    fireEvent.change(await screen.findByLabelText('問卷說明'), { target: { value: '尚未儲存的說明' } });
    fireEvent.click(button);
    const unintended = screen.queryByRole('button', { name: confirm });
    if (unintended) await act(async () => { fireEvent.click(unintended); });
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/請先儲存變更/)).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存變更' })); });
    expect(api.patch).toHaveBeenCalledWith('/surveys/created', expect.objectContaining({ description: '尚未儲存的說明' }));
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: confirm })); });
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/surveys/created/' + path);
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['paused', 'closed'])('keeps unsaved published info available to copy when another tab changes status to %s', async status => {
  const { client, view, survey } = openPublishedInfo();
  try {
    const description = await screen.findByDisplayValue('原說明');
    fireEvent.change(description, { target: { value: '保留本機說明' } });
    act(() => { client.setQueryData(['surveys', 'created'], { ...survey, status }); });
    await waitFor(() => expect(screen.queryByText('已發布')).toBeNull());
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByText(/請先複製/)).toBeTruthy();
    const retained = screen.getByDisplayValue('保留本機說明') as HTMLTextAreaElement;
    expect(retained.disabled).toBe(false);
    expect(retained.readOnly).toBe(true);
    expect(api.patch).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['button', 'shortcut'])('keeps edits made during a pending published info save via %s', async method => {
  const { client, view, survey } = openPublishedInfo();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  vi.mocked(api.patch).mockImplementationOnce(async (_, changes) => {
    await pending;
    return { data: { ...survey, ...(typeof changes === 'object' && changes) } };
  });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  try {
    const description = await screen.findByDisplayValue('原說明') as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: '第一版說明' } });
    if (method === 'shortcut') fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    else fireEvent.click(button('儲存變更'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    fireEvent.change(description, { target: { value: '繼續編輯的第二版' } });
    await act(async () => { finish(); });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(description.value).toBe('繼續編輯的第二版');
    expect(screen.getByText(/已儲存前一版/)).toBeTruthy();
    expect(button('結案問卷').disabled).toBe(true);
    expect(button('下架/暫停問卷').disabled).toBe(true);
    expect(api.patch).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(button('儲存變更')); });
    expect(api.patch).toHaveBeenNthCalledWith(2, '/surveys/created', expect.objectContaining({ description: '繼續編輯的第二版' }));
    await waitFor(() => expect(button('結案問卷').disabled).toBe(false));
    expect(description.value).toBe('繼續編輯的第二版');
    expect(api.post).not.toHaveBeenCalled();
  } finally {
    finish();
    view.unmount();
    client.clear();
  }
});

it.each([
  ['lost response', { code: 'ERR_NETWORK' }, 'paused'],
  ['conflict', { response: { status: 409 } }, 'closed'],
  ['already changed', { response: { status: 400 } }, 'paused'],
  ['delayed', { response: { status: 500 } }, 'closed'],
  ['read failure', { code: 'ETIMEDOUT' }, 'closed'],
  ['unchanged', { response: { status: 408 } }, 'published'],
] as const)('rechecks published info status without resubmitting after %s', async (outcome, error, status) => {
  const { client, view, survey } = openPublishedInfo();
  const pause = status === 'paused';
  try {
    const action = await screen.findByRole('button', { name: pause ? '下架/暫停問卷' : '結案問卷' });
    client.setQueryData(['wallet'], {});
    client.setQueryData(['surveys', 'mine'], []);
    let checks = 0;
    vi.mocked(api.get).mockImplementation(async url => {
      if (url !== '/surveys/created') return { data: null };
      checks++;
      if (checks === 1 && outcome === 'read failure') throw new Error('unavailable');
      return { data: checks === 1 && outcome === 'delayed' ? survey : { ...survey, status } };
    });
    vi.mocked(api.post).mockRejectedValueOnce(error);
    fireEvent.click(action);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: pause ? '確認下架' : '確認結案' })); });
    expect(checks).toBe(1);
    if (outcome === 'delayed' || outcome === 'read failure' || outcome === 'unchanged') {
      const check = await screen.findByRole('button', { name: '查詢問卷狀態' });
      expect(screen.queryByText(/結案失敗/)).toBeNull();
      expect(screen.queryByRole('button', { name: '結案問卷' })).toBeNull();
      expect(screen.queryByRole('button', { name: '下架/暫停問卷' })).toBeNull();
      await act(async () => { fireEvent.click(check); });
      expect(checks).toBe(2);
    }
    if (status === 'published') {
      await screen.findByRole('button', { name: '結案問卷' });
      expect(router.replace).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/dashboard/surveys/created/stats'));
      expect(client.getQueryState(['surveys', 'mine'])?.isInvalidated).toBe(true);
      if (status === 'closed') expect(client.getQueryState(['wallet'])?.isInvalidated).toBe(true);
    }
    expect(api.post).toHaveBeenCalledExactlyOnceWith(pause ? '/surveys/created/pause' : '/surveys/created/close');
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['button', 'shortcut'])('does not replay an offline published info save via %s on reconnect', async method => {
  const wasOnline = onlineManager.isOnline();
  const { client, view } = openPublishedInfo();
  try {
    const description = await screen.findByDisplayValue('原說明') as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: '離線舊版' } });
    // A browser can start offline before TanStack receives its first network event.
    const browser = method === 'shortcut' ? vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false) : null;
    if (!browser) onlineManager.setOnline(false);
    await act(async () => {
      if (method === 'shortcut') fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      else fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    });
    fireEvent.change(description, { target: { value: '離線修改後的新版' } });
    browser?.mockRestore();
    await act(async () => { onlineManager.setOnline(true); });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByText(/目前離線，未儲存變更/)).toBeTruthy();
    expect(description.value).toBe('離線修改後的新版');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '結案問卷' }).disabled).toBe(true);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存變更' })); });
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/surveys/created', expect.objectContaining({ description: '離線修改後的新版' }));
    await screen.findByRole('button', { name: '已儲存' });
  } finally {
    view.unmount();
    onlineManager.setOnline(wasOnline);
    client.clear();
  }
});

it('keeps the original published edit revision across a background refresh and conflict', async () => {
  const { client, view, survey } = openPublishedInfo();
  try {
    const description = await screen.findByDisplayValue('原說明') as HTMLTextAreaElement;
    fireEvent.change(description, { target: { value: '我尚未儲存的說明' } });
    const newer = { ...survey, title: '另一頁修改的標題', updatedAt: '2026-01-01T00:01:00.000Z' };
    act(() => { client.setQueryData(['surveys', 'created'], newer); });
    await waitFor(() => expect(client.getQueryData(['surveys', 'created'])).toEqual(newer));
    vi.mocked(api.patch).mockRejectedValue({ response: { status: 409 } });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存變更' })); });
      expect(api.patch).toHaveBeenNthCalledWith(attempt, '/surveys/created', expect.objectContaining({
        editorRevision: survey.updatedAt, description: '我尚未儲存的說明',
      }));
      expect(description.value).toBe('我尚未儲存的說明');
      expect(screen.getByText(/請先複製.*重新整理/)).toBeTruthy();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: '結案問卷' }).disabled).toBe(true);
    }
  } finally {
    view.unmount();
    client.clear();
  }
});

it('advances the published edit revision when typing during a successful save', async () => {
  const { client, view, survey } = openPublishedInfo();
  try {
    const description = await screen.findByDisplayValue('原說明');
    fireEvent.change(description, { target: { value: '第一版' } });
    const updatedAt = '2026-01-01T00:01:00.000Z';
    vi.mocked(api.patch).mockImplementationOnce(async () => {
      fireEvent.change(description, { target: { value: '第二版' } });
      return { data: { ...survey, description: '第一版', updatedAt } };
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存變更' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存變更' })); });
    expect(api.patch).toHaveBeenNthCalledWith(2, '/surveys/created', expect.objectContaining({
      editorRevision: updatedAt, description: '第二版',
    }));
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['draft', 'published'])('can clear thank-you settings on a %s survey after a JSON round trip', async status => {
  if (status === 'published') searchParams.set('edit', '1');
  let survey = {
    id: 'created', title: '結束設定測試', status, type: 'standard', questions: [],
    externalUrl: 'https://example.test/form', updatedAt: '2026-01-01T00:00:00.000Z',
    thankYouMessage: '原本的感謝文字', thankYouRedirectUrl: 'https://example.test/old',
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? survey : null }));
  vi.mocked(api.patch).mockImplementation(async (_, changes) => {
    survey = { ...survey, ...JSON.parse(JSON.stringify(changes)) };
    return { data: survey };
  });
  saved.mockReturnValue(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByRole('button', { name: /結束設定/ }));
    fireEvent.change(screen.getByDisplayValue(survey.thankYouMessage), { target: { value: '  ' } });
    fireEvent.change(screen.getByDisplayValue(survey.thankYouRedirectUrl), { target: { value: '' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: status === 'draft' ? '儲存草稿' : '儲存變更' }));
    });
    await screen.findByRole('button', { name: '已儲存' });
    expect(survey).toMatchObject({ thankYouMessage: null, thankYouRedirectUrl: null });
    expect(screen.queryByDisplayValue('https://example.test/old')).toBeNull();
    expect(screen.queryByDisplayValue('原本的感謝文字')).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['draft', 'published'])('can remove the cover from a %s survey without removing welcome images', async status => {
  if (status === 'published') searchParams.set('edit', '1');
  const survey = {
    id: 'created', title: '封面測試', status, type: 'standard', questions: [],
    externalUrl: 'https://example.test/form', updatedAt: '2026-01-01T00:00:00.000Z',
    coverImageUrl: '/uploads/cover.jpg', welcomeImages: ['/uploads/welcome.png'],
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? survey : null }));
  vi.mocked(api.patch).mockImplementation(async (_, changes) => ({
    data: { ...survey, ...JSON.parse(JSON.stringify(changes)) },
  }));
  saved.mockReturnValue(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    const cover = await screen.findByAltText('封面圖片');
    fireEvent.click(within(cover.parentElement!).getByRole('button', { name: '移除' }));
    expect(screen.queryByAltText('封面圖片')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: status === 'draft' ? '儲存草稿' : '儲存變更' }));
    });
    await screen.findByRole('button', { name: '已儲存' });
    expect(client.getQueryData(['surveys', 'created'])).toMatchObject({
      coverImageUrl: null, welcomeImages: survey.welcomeImages,
    });
    expect(screen.queryByAltText('封面圖片')).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each([
  ['new', 'move'], ['new', 'delete'], ['new', 'duplicate'],
  ['draft', 'move'], ['draft', 'delete'],
])('keeps an in-flight question image with its owner on %s / %s', async (mode, action) => {
  const draft = {
    id: 'created', status: 'draft', type: 'standard', title: '題目圖片', updatedAt: '2026-01-01T00:00:00.000Z',
    questions: ['甲', '乙'].map((title, sortOrder) => ({ type: 'text', title, sortOrder, isRequired: true })),
  };
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  vi.mocked(api.post).mockImplementation(async url => {
    if (url !== '/upload/image') return { data: { totalSeconds: 60, suggestedRange: { economical: 5, fair: 10, fast: 15 } } };
    await pending;
    return { data: { data: { url: '/uploads/late.png' } } };
  });
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}>
    {mode === 'new' ? <NewSurveyPage /> : <SurveyDetailPage />}
  </QueryClientProvider>);
  try {
    if (mode === 'new') {
      fireEvent.click(await screen.findByRole('button', { name: '+ 新增題目' }));
      draft.questions.forEach(({ title }, index) => {
        fireEvent.change(screen.getByLabelText(`第 ${index + 1} 題文字`), { target: { value: title } });
      });
    }
    await screen.findByLabelText('第 2 題文字');
    const images = () => screen.getAllByText('題目圖片（選填）').map(label => label.parentElement!);
    const input = images()[action === 'duplicate' ? 1 : 0].querySelector('input')!;
    fireEvent.change(input, { target: { files: [new File(['test'], 'late.png', { type: 'image/png' })] } });
    expect(vi.mocked(api.post).mock.calls.some(([url]) => url === '/upload/image')).toBe(true);
    const label = action === 'move' ? '下移第 1 題' : action === 'delete' ? '刪除' : '複製此題';
    fireEvent.click(screen.getAllByRole('button', { name: label })[0]);
    await act(async () => { finish(); });
    const titles = screen.getAllByPlaceholderText<HTMLInputElement>('題目文字').map(input => input.value);
    const pictured = titles.filter((_, i) => images()[i].querySelector('img'));
    expect(pictured).toEqual(action === 'delete' ? [] : [action === 'move' ? '甲' : '乙']);
    expect(titles).toEqual(action === 'delete' ? ['乙'] : action === 'move' ? ['乙', '甲'] : ['甲', '甲（複本）', '乙']);
  } finally {
    finish();
    view.unmount();
    client.clear();
  }
});

it.each(['draft', 'published'])('keeps the saved %s cover removal when an older read finishes last', async status => {
  if (status === 'published') searchParams.set('edit', '1');
  const survey = {
    id: 'created', status, title: '移除封面', type: 'standard', questions: [],
    externalUrl: 'https://example.test/form', coverImageUrl: '/uploads/old.jpg',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const key = ['surveys', survey.id];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(key, survey);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const read = vi.fn(async () => { await delayed; return { data: survey }; });
  vi.mocked(api.get).mockImplementation(async url => url === '/surveys/created' ? read() : { data: null });
  vi.mocked(api.patch).mockImplementation(async (_, changes) => ({
    data: { ...survey, ...JSON.parse(JSON.stringify(changes)), updatedAt: '2026-01-01T00:01:00.000Z' },
  }));
  saved.mockReturnValue(true);
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    const cover = await screen.findByAltText('封面圖片');
    fireEvent.click(within(cover.parentElement!).getByRole('button', { name: '移除' }));
    const refresh = client.refetchQueries({ queryKey: key, exact: true });
    expect(read).toHaveBeenCalledOnce();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: status === 'draft' ? '儲存草稿' : '儲存變更' }));
    });
    await screen.findByRole('button', { name: '已儲存' });
    expect(client.getQueryData(key)).toMatchObject({ coverImageUrl: null });
    await act(async () => { release(); await refresh; });
    expect(client.getQueryData(key)).toMatchObject({ coverImageUrl: null });
    expect(screen.queryByAltText('封面圖片')).toBeNull();

    // A later, intentional refresh should still pick up another tab's new cover.
    vi.mocked(api.get).mockResolvedValueOnce({ data: {
      ...survey, coverImageUrl: '/uploads/new.jpg', updatedAt: '2026-01-01T00:02:00.000Z',
    } });
    await act(async () => { await client.refetchQueries({ queryKey: key, exact: true }); });
    await waitFor(() => expect(screen.getByAltText('封面圖片').getAttribute('src')).toContain('/uploads/new.jpg'));
    expect(api.patch).toHaveBeenCalledOnce();
  } finally {
    release();
    view.unmount();
    client.clear();
  }
});

it('preserves the first edit made as soon as the loaded form becomes interactive', async () => {
  searchParams.set('edit', '1');
  const survey = {
    id: 'created', title: '首次編輯', status: 'published', type: 'standard', questions: [],
    externalUrl: 'https://example.test/form', updatedAt: '2026-01-01T00:00:00.000Z',
    coverImageUrl: '/uploads/cover.jpg',
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? survey : null }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let clicked = false;
  // Interact at first commit, before passive effects can run again.
  function removeWhenReady() {
    if (clicked) return;
    const image = screen.queryByAltText('封面圖片');
    if (!image) return;
    clicked = true;
    within(image.parentElement!).getByRole('button', { name: '移除' }).click();
  }
  const view = render(
    <QueryClientProvider client={client}>
      <Profiler id="editor" onRender={removeWhenReady}><SurveyDetailPage /></Profiler>
    </QueryClientProvider>,
  );
  try {
    await screen.findByRole('button', { name: '儲存變更' });
    expect(clicked).toBe(true);
    expect(screen.queryByAltText('封面圖片')).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['new', 'draft'])('does not replay a %s survey save after losing the connection during draft sync', async mode => {
  const wasOnline = onlineManager.isOnline();
  const draft = {
    id: 'created', status: 'draft', title: '測試', type: 'standard', questions: [],
    externalUrl: 'https://example.test/form', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  mockPricingAndPublish();
  vi.mocked(api.patch).mockImplementation(async (_, changes) => ({
    data: { ...draft, ...(typeof changes === 'object' && changes) },
  }));
  saved.mockReturnValue(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = mode === 'new' ? NewSurveyPage : SurveyDetailPage;
  const view = render(<QueryClientProvider client={client}><Page /></QueryClientProvider>);
  try {
    if (mode === 'new') {
      fireEvent.click(screen.getByText('外部問卷連結'));
      fireEvent.change(screen.getByLabelText('外部問卷網址'), { target: { value: draft.externalUrl } });
    }
    const title = (await screen.findAllByLabelText('問卷標題')).at(-1)!;
    fireEvent.change(title, { target: { value: '舊內容' } });
    // An acknowledged draft version does not imply the survey can still be written.
    prepareSave.mockImplementationOnce(async () => {
      onlineManager.setOnline(false);
      return { editorVersion: 1 };
    });
    await save();
    // The independent pricing estimate can be waiting for connectivity.
    const pending = client.isMutating({
      predicate: mutation => (mutation.state.variables as { editorVersion?: number })?.editorVersion === 1,
    });
    await act(async () => { onlineManager.setOnline(true); });
    expect(api.post).not.toHaveBeenCalledWith('/surveys', expect.anything());
    expect(api.patch).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    expect(pending).toBe(0);
    expect(screen.getByText(/目前離線，未儲存/)).toBeTruthy();
    fireEvent.change(title, { target: { value: '重新連線後' } });
    await save();
    const latest = expect.objectContaining({ title: '重新連線後' });
    if (mode === 'new') expect(api.post).toHaveBeenCalledWith('/surveys', latest);
    else expect(api.patch).toHaveBeenCalledExactlyOnceWith('/surveys/created', latest);
    expect(saved).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

it.each(['success', 'sync error', 'create error'])('prevents repeat creation while preparing a new survey on %s', async outcome => {
  const url = openSurvey('mutual');
  fireEvent.change(url, { target: { value: 'https://example.test/first' } });
  let finish!: () => void;
  const delayed = new Promise<void>(resolve => { finish = resolve; });
  prepareSave.mockImplementationOnce(async () => {
    await delayed;
    if (outcome === 'sync error') throw new Error('sync failed');
    return { editorVersion: 1 };
  });
  if (outcome === 'create error') vi.mocked(api.post).mockRejectedValueOnce(new Error('create failed'));
  const button = screen.getByRole<HTMLButtonElement>('button', { name: '儲存草稿' });
  await save();
  const busy = button.disabled;
  const locked = url.closest('main')!.hasAttribute('inert');
  fireEvent.click(button);
  await act(async () => { finish(); });
  expect(prepareSave).toHaveBeenCalledOnce();
  expect(busy).toBe(true);
  expect(locked).toBe(true);
  if (outcome !== 'success') {
    expect(push).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
    expect(url.closest('main')!.hasAttribute('inert')).toBe(false);
    fireEvent.change(url, { target: { value: 'https://example.test/latest' } });
    await save();
    expect(api.post).toHaveBeenLastCalledWith('/surveys', expect.objectContaining({
      externalUrl: 'https://example.test/latest',
    }));
  }
  expect(saved).toHaveBeenCalledOnce();
  expect(push).toHaveBeenCalledExactlyOnceWith('/dashboard/surveys/created');
  // A slow route change must not offer another create action.
  expect((await screen.findByRole('link', { name: '繼續編輯問卷' })).getAttribute('href')).toBe('/dashboard/surveys/created');
  expect(screen.queryByRole('button', { name: '儲存草稿' })).toBeNull();
});

function startImageUpload(label: RegExp, name: string) {
  let finish!: () => void;
  let fail!: () => void;
  vi.mocked(api.post).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = () => resolve({ data: { data: { url: '/uploads/' + name } } });
    fail = () => reject(new Error('upload failed'));
  }));
  const input = screen.getByText(label).parentElement!.querySelector('input[type=file]')!;
  fireEvent.change(input, { target: { files: [new File(['test'], name, { type: 'image/png' })] } });
  return { finish, fail };
}

it.each(['success', 'failure'])('waits for every image before creating a survey after upload %s', async outcome => {
  const url = openSurvey('mutual');
  fireEvent.change(url, { target: { value: 'https://example.test/form' } });
  const cover = startImageUpload(/^封面圖片（/, 'cover.png');
  const welcome = startImageUpload(/^新增歡迎圖/, 'welcome.png');
  try {
    await save();
    expect(prepareSave).not.toHaveBeenCalled();
    expect(screen.getByText(/圖片正在上傳/)).toBeTruthy();
    await act(async () => cover.finish());
    await save();
    expect(prepareSave).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    await act(async () => outcome === 'success' ? welcome.finish() : welcome.fail());
    if (outcome === 'failure') expect(screen.getByText('上傳失敗')).toBeTruthy();
    await save();
    expect(api.post).toHaveBeenCalledWith('/surveys', expect.objectContaining({
      coverImageUrl: '/uploads/cover.png',
      welcomeImages: outcome === 'success' ? ['/uploads/welcome.png'] : undefined,
    }));
    expect(prepareSave).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledOnce();
  } finally {
    await act(async () => { cover.finish(); welcome.finish(); });
  }
});

it('does not publish an unchanged draft until the new question image is ready', async () => {
  const draft = {
    id: 'created', status: 'draft', title: '防止漏圖', type: 'standard', rewardMode: 'fixed', rewardPoints: 0,
    updatedAt: '2026-01-01T00:00:00.000Z', targetCount: 10,
    questions: [{ type: 'text', title: '請描述圖片', sortOrder: 0, isRequired: true }],
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  vi.mocked(api.patch).mockImplementation(async (_, changes) => ({
    data: { ...draft, ...(typeof changes === 'object' && changes) },
  }));
  saved.mockReturnValue(true);
  mockPricingAndPublish();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
  try {
    const publish = await screen.findByRole('button', { name: '發布' });
    const question = startImageUpload(/^題目圖片（選填）/, 'question.png');
    await act(async () => { fireEvent.click(publish); });
    expect(screen.queryByRole('button', { name: '確認發布' })).toBeNull();
    expect(screen.getByText(/圖片正在上傳/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('問卷說明'), { target: { value: '請看圖回答' } });
    await act(async () => { fireEvent.keyDown(window, { ctrlKey: true, key: 's' }); });
    expect(prepareSave).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
    await act(async () => question.finish());
    await act(async () => { fireEvent.click(publish); });
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/surveys/created', expect.objectContaining({
      questions: [expect.objectContaining({ imageUrl: '/uploads/question.png' })],
    }));
    expect(await screen.findByRole('button', { name: '確認發布' })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

it('releases the save guard immediately when a cover replacement is cancelled', async () => {
  const { view, client } = openPublishedInfo();
  try {
    await screen.findByText(/^封面圖片（/);
    const first = startImageUpload(/^封面圖片（/, 'first.png');
    await act(async () => first.finish());
    const replacement = startImageUpload(/^封面圖片（/, 'late.png');
    const submit = () => fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    await act(async () => { submit(); });
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByText(/圖片正在上傳/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    await act(async () => { submit(); });
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/surveys/created', expect.objectContaining({ coverImageUrl: null }));
    await act(async () => replacement.finish());
    expect(screen.queryByAltText('封面圖片')).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

it('waits for the editor to render the uploaded cover before taking the save snapshot', async () => {
  const url = openSurvey('mutual');
  fireEvent.change(url, { target: { value: 'https://example.test/form' } });
  const button = screen.getByRole('button', { name: '儲存草稿' });
  const cover = startImageUpload(/^封面圖片（/, 'new.png');
  await act(async () => {
    cover.finish();
    await Promise.resolve();
    // The response arrived, but the parent has not yet committed its new value.
    fireEvent.click(button);
  });
  expect(prepareSave).not.toHaveBeenCalled();
  expect(screen.getByAltText('封面圖片').getAttribute('src')).toContain('/uploads/new.png');
  await save();
  expect(api.post).toHaveBeenCalledWith('/surveys', expect.objectContaining({ coverImageUrl: '/uploads/new.png' }));
});

it.each(['new', 'draft'])('merges simultaneous question and option images in the %s editor', async mode => {
  const draft = {
    id: 'created', status: 'draft', title: '圖片測試', type: 'standard', updatedAt: '2026-01-01T00:00:00.000Z',
    questions: [{
      title: '選圖', type: 'single_choice', sortOrder: 0, isRequired: true,
      options: ['A', 'B'].map((label, sortOrder) => ({ label, sortOrder })),
      config: { variant: 'image_choice', imageUrls: ['/uploads/a.png', '/uploads/b.png'] },
    }],
  };
  vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
  vi.mocked(api.post).mockImplementation(async url => ({ data: url === '/surveys/pricing-advice'
    ? { totalSeconds: 60, suggestedRange: { economical: 5, fair: 10, fast: 15 } } : draft }));
  vi.mocked(api.patch).mockImplementation(async (_, changes) => ({
    data: { ...draft, ...(typeof changes === 'object' && changes) },
  }));
  saved.mockReturnValue(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Page = mode === 'new' ? NewSurveyPage : SurveyDetailPage;
  const view = render(<QueryClientProvider client={client}><Page /></QueryClientProvider>);
  try {
    if (mode === 'new') {
      fireEvent.change(screen.getByLabelText('第 1 題類型'), { target: { value: 'image_choice' } });
      fireEvent.change(screen.getByPlaceholderText('題目文字'), { target: { value: '選圖' } });
      fireEvent.change(screen.getByPlaceholderText('選項 1'), { target: { value: 'A' } });
      fireEvent.change(screen.getByPlaceholderText('選項 2'), { target: { value: 'B' } });
    }
    await screen.findByText('選項 2 圖片');
    const question = startImageUpload(/^題目圖片（選填）/, 'question.png');
    const a = startImageUpload(/^選項 1 圖片$/, 'one.png');
    const b = startImageUpload(/^選項 2 圖片$/, 'two.png');
    fireEvent.click(screen.getByLabelText('上移選項 2'));
    fireEvent.change(screen.getByPlaceholderText('選項 1'), { target: { value: '新版 B' } });
    const uploads = [question, a, b];
    if (mode === 'draft') uploads.reverse();
    await act(async () => { uploads.forEach(upload => upload.finish()); });
    expect(screen.getByLabelText<HTMLInputElement>('選項 1 圖片網址').value).toBe('/uploads/two.png');
    expect(screen.getByLabelText<HTMLInputElement>('選項 2 圖片網址').value).toBe('/uploads/one.png');
    await save();
    const changes = expect.objectContaining({
      questions: [expect.objectContaining({
        imageUrl: '/uploads/question.png',
        options: [expect.objectContaining({ label: '新版 B' }), expect.objectContaining({ label: 'A' })],
        config: expect.objectContaining({ imageUrls: ['/uploads/two.png', '/uploads/one.png'] }),
      })],
    });
    if (mode === 'new') expect(api.post).toHaveBeenCalledWith('/surveys', changes);
    else expect(api.patch).toHaveBeenCalledExactlyOnceWith('/surveys/created', changes);
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['success', 'failure'])('protects a published survey during image uploads until %s', async outcome => {
  const { client, view } = openPublishedInfo();
  try {
    const pause = await screen.findByRole<HTMLButtonElement>('button', { name: '下架/暫停問卷' });
    const close = screen.getByRole<HTMLButtonElement>('button', { name: '結案問卷' });
    const cover = startImageUpload(/^封面圖片（/, 'cover.png');
    const welcome = startImageUpload(/^新增歡迎圖/, 'welcome.png');
    expect(pause.disabled).toBe(true);
    expect(close.disabled).toBe(true);
    expect(screen.getByRole('button', { name: '圖片上傳中…' })).toBeTruthy();

    await act(async () => welcome.fail());
    expect(pause.disabled).toBe(true);
    expect(close.disabled).toBe(true);
    expect(api.patch).not.toHaveBeenCalled();
    await act(async () => outcome === 'success' ? cover.finish() : cover.fail());
    if (outcome === 'success') {
      expect(pause.disabled).toBe(true);
      expect(close.disabled).toBe(true);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '儲存變更' })); });
      expect(api.patch).toHaveBeenCalledWith('/surveys/created', expect.objectContaining({
        coverImageUrl: '/uploads/cover.png',
      }));
    } else {
      expect(api.patch).not.toHaveBeenCalled();
    }
    await waitFor(() => expect(pause.disabled).toBe(false));
    expect(close.disabled).toBe(false);
    expect(screen.getByRole('button', { name: '已儲存' })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

it('asks before leaving a published survey with a pending image upload', async () => {
  const { client, view } = openPublishedInfo();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    const back = await screen.findByRole('button', { name: '返回儀表板' });
    const cover = startImageUpload(/^封面圖片（/, 'cover.png');
    fireEvent.click(back);
    expect(confirm).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();
    await act(async () => cover.fail());
    fireEvent.click(back);
    expect(confirm).toHaveBeenCalledOnce();
    expect(push).toHaveBeenCalledExactlyOnceWith('/dashboard');
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['welcomeImages', 'thankYouImages'])('keeps a pending upload when removing another image from %s', async field => {
  const { client, view } = openPublishedInfo();
  try {
    const end = await screen.findByRole('button', { name: /結束設定/ });
    if (field === 'thankYouImages') fireEvent.click(end);
    const upload = (name: string) => startImageUpload(/^新增歡迎圖/, name);
    const submit = () => fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    const old = upload('old.png');
    await act(async () => old.finish());
    const pending = upload('pending.png');
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    await act(async () => { submit(); });
    expect(api.patch).not.toHaveBeenCalled();
    expect(screen.getByText(/圖片正在上傳/)).toBeTruthy();

    await act(async () => pending.finish());
    const next = upload('next.png');
    await act(async () => next.finish());
    await act(async () => { submit(); });
    expect(api.patch).toHaveBeenCalledExactlyOnceWith('/surveys/created', expect.objectContaining({
      [field]: ['/uploads/pending.png', '/uploads/next.png'],
    }));
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['end', 'welcome', 'question', 'flow', 'add', 'duplicate'] as const)(
  'keeps an upload alive when switching editor panels via %s',
  async action => {
    const draft = {
      id: 'created', title: '面板切換', status: 'draft', type: 'standard', updatedAt: '2026-01-01T00:00:00.000Z',
      questions: [{ title: '建議', type: 'text', sortOrder: 0, isRequired: true }],
    };
    vi.mocked(api.get).mockImplementation(async url => ({ data: url === '/surveys/created' ? draft : null }));
    mockPricingAndPublish();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><SurveyDetailPage /></QueryClientProvider>);
    try {
      const end = await screen.findByRole('button', { name: /結束設定/ });
      const welcome = screen.getByRole('button', { name: /歡迎頁面/ });
      const question = within(end.closest('aside')!).getByText('Q1');
      if (action === 'welcome') fireEvent.click(end);
      if (action === 'end') fireEvent.click(question);
      const file = startImageUpload(action === 'end' ? /^題目圖片（選填）/ : /^新增歡迎圖/, 'pending.png');
      if (action === 'flow') fireEvent.click(screen.getByRole('button', { name: '流程' }));
      const target = {
        end: () => end,
        welcome: () => welcome,
        question: () => question,
        flow: () => screen.getByRole('button', { name: /Q1 建議/ }),
        add: () => within(screen.getByRole('main')).getByRole('button', { name: '+ 新增題目' }),
        duplicate: () => screen.getByRole('button', { name: '複製此題' }),
      }[action]();
      fireEvent.click(target);
      expect(screen.getByText(/圖片正在上傳/)).toBeTruthy();
      await act(async () => file.finish());
      expect(view.container.querySelector('img[src$="/pending.png"]')).toBeTruthy();
      fireEvent.click(target);
      if (action === 'end') expect(screen.getByText(/感謝頁圖片/)).toBeTruthy();
      else if (action === 'welcome') expect(screen.getByLabelText('問卷說明')).toBeTruthy();
      else expect(screen.queryByLabelText('問卷說明')).toBeNull();
    } finally {
      view.unmount();
      client.clear();
    }
  },
);

it.each(['new', 'published'])('guards browser navigation while only image uploads are pending in %s', async mode => {
  const { client, view } = mode === 'published' ? openPublishedInfo() : openBlankEditor();
  const blocked = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  try {
    await screen.findByText(/^封面圖片（/);
    expect(blocked()).toBe(false);
    const cover = startImageUpload(/^封面圖片（/, 'cover.png');
    const welcome = startImageUpload(/^新增歡迎圖/, 'welcome.png');
    expect(blocked()).toBe(true);
    await act(async () => welcome.fail());
    expect(blocked()).toBe(true);
    await act(async () => cover.fail());
    expect(blocked()).toBe(false);
  } finally {
    view.unmount();
    client.clear();
  }
});

function openBlankEditor() {
  vi.mocked(api.get).mockResolvedValue({ data: null });
  mockPricingAndPublish();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><NewSurveyPage /></QueryClientProvider>);
  return { client, view };
}

it.each(['← 返回', '匯入表單'])('asks before leaving the new editor via %s during an upload', async name => {
  const { client, view } = openBlankEditor();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    const button = await screen.findByRole('button', { name });
    const cover = startImageUpload(/^封面圖片（/, 'cover.png');
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledOnce();
    expect(router.back).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
    await act(async () => cover.fail());
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledOnce();
    if (name === '← 返回') expect(router.back).toHaveBeenCalledOnce();
    else expect(push).toHaveBeenCalledExactlyOnceWith('/dashboard/surveys/import');
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each(['standard', 'mutual'])('preserves a question upload while trying an external %s link', async mode => {
  const { client, view } = openBlankEditor();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    if (mode === 'mutual') fireEvent.click(screen.getByText('互惠（兩人互填）'));
    const upload = startImageUpload(/^題目圖片（選填）/, 'pending.png');
    if (mode === 'standard') fireEvent.click(screen.getByText('外部問卷連結'));
    const input = screen.getByLabelText(mode === 'mutual' ? '外部問卷連結' : '外部問卷網址');
    fireEvent.change(input, { target: { value: 'https://example.test/form' } });
    expect(screen.queryByRole('region', { name: '編輯題目' })).toBeNull();
    await save();
    expect(prepareSave).not.toHaveBeenCalled();
    expect(screen.getByText(/圖片正在上傳/)).toBeTruthy();

    await act(async () => upload.finish());
    await save();
    expect(confirm).toHaveBeenCalledOnce();
    expect(prepareSave).not.toHaveBeenCalled();
    if (mode === 'mutual') fireEvent.change(input, { target: { value: '' } });
    else fireEvent.click(screen.getByText('標準（付費取樣）'));
    expect(screen.getByAltText('已上傳圖片').getAttribute('src')).toContain('/uploads/pending.png');
  } finally {
    view.unmount();
    client.clear();
  }
});
