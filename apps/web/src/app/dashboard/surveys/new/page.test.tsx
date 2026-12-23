import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SurveyDetailPage from '../[id]/page';
import NewSurveyPage from './page';

const { push, prepareSave, saved } = vi.hoisted(() => ({
  push: vi.fn(), prepareSave: vi.fn(async () => ({})), saved: vi.fn(),
}));
const router = { push, replace: vi.fn() };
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
