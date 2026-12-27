import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SurveyStatsPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'survey' }), useRouter: () => ({}) }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/stats/ai-report-export', () => ({ AiReportExport: () => <button>匯出報告</button> }));

const saved = (summary: string) => ({ data: { report: {
  summary, reportType: 'simple', keyFindings: [], concerns: [], recommendations: [],
  generatedAt: '2026-12-01T00:00:00Z', sampleSize: 8,
} } });

function renderStats(
  read: () => unknown,
  usage: () => unknown = () => ({ data: null }),
  taskModels: Promise<{ data: { analysis: string } }> | null = null,
  read45: () => unknown = () => ({ data: { report: null } }),
) {
  vi.mocked(api.post).mockReset();
  const readSurvey = vi.fn().mockResolvedValue({ data: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(api.get).mockReset().mockImplementation(async (url, config) => {
    if (url === '/ai/analyze-responses/saved') {
      const params = config?.params;
      return params && typeof params === 'object' && 'model' in params &&
        params.model === 'glm-4.5-flash' ? read45() : read();
    }
    if (url === '/ai/analyze-responses/history') return { data: {items: [{id:'1',report:saved('歷史合成版本').data.report}], more:false} };
    if (url === '/user/usage') return usage();
    if (url === '/ai/task-models') return taskModels;
    if (url === '/surveys/survey') return readSurvey();
    if (url === '/surveys/survey/stats') return { data: {
      title: '測試問卷', totalResponses: 8, targetCount: 10, questionStats: [],
    } };
    if (url.endsWith('/trend')) return { data: [] };
    return { data: null };
  });
  const view = render(<QueryClientProvider client={client}><SurveyStatsPage /></QueryClientProvider>);
  return { view, client, readSurvey };
}

it('hides a superseded report when refresh fails and retries the read without generating again', async () => {
  const read = vi.fn().mockResolvedValueOnce(saved('先前的摘要'))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(saved('最新的摘要'));
  const { view, client } = renderStats(read);
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } });
  try {
    expect(await screen.findByText('先前的摘要')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('分析中…')).toBeNull());
    expect.soft(screen.queryByText('先前的摘要')).toBeNull();
    expect.soft(screen.queryByText('匯出報告')).toBeNull();
    const retry = await screen.findByRole('button', { name: '重新讀取報告' });
    expect(screen.getByText(/無法讀取最新報告/)).toBeTruthy();
    fireEvent.click(retry);
    expect(await screen.findByText('最新的摘要')).toBeTruthy();
    expect(screen.queryByText(/無法讀取最新報告/)).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

it('resumes the free read on reconnect without queuing a generation while offline', async () => {
  const read = vi.fn().mockResolvedValueOnce(saved('先前的摘要')).mockResolvedValue(saved('最新的摘要'));
  const { view, client } = renderStats(read);
  const wasOnline = onlineManager.isOnline();
  vi.mocked(api.post).mockResolvedValue({ data: { ...saved('手動生成的摘要').data.report, persisted: true } });
  try {
    expect(await screen.findByText('先前的摘要')).toBeTruthy();
    await act(async () => {
      onlineManager.setOnline(false);
      await client.invalidateQueries({ queryKey: ['surveys', 'survey', 'ai-insights-saved'] });
    });
    expect(await screen.findByText(/無法讀取最新報告/)).toBeTruthy();
    const generate = screen.getByRole<HTMLButtonElement>('button', { name: '生成報告' });
    expect(generate.disabled).toBe(true);
    expect(screen.getByText(/目前離線/)).toBeTruthy();
    fireEvent.click(generate);
    await act(async () => { onlineManager.setOnline(true); });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(api.post).not.toHaveBeenCalled();
    expect(await screen.findByText('最新的摘要')).toBeTruthy();
    expect(screen.queryByText(/目前離線/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    expect(await screen.findByText('手動生成的摘要')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

it('recovers a saved report and quota if the connection drops after sending the request', async () => {
  const read = vi.fn().mockResolvedValueOnce(saved('先前的摘要')).mockResolvedValue(saved('斷線期間已儲存的摘要'));
  const quota = (remaining: number) => ({ data: {
    tier: 'free', limits: { analyzeResponses: 5 }, remaining: { analyzeResponses: remaining },
  } });
  const usage = vi.fn().mockResolvedValueOnce(quota(5)).mockResolvedValue(quota(4));
  const { view, client } = renderStats(read, usage);
  const wasOnline = onlineManager.isOnline();
  vi.mocked(api.post).mockImplementationOnce(async () => {
    onlineManager.setOnline(false);
    throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
  });
  try {
    expect(await screen.findByText('先前的摘要')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    expect(await screen.findByText(/無法確認這次分析是否完成/)).toBeTruthy();
    expect(screen.queryByText('先前的摘要')).toBeNull();
    expect(screen.queryByText('匯出報告')).toBeNull();
    expect(screen.queryByText(/產生洞察失敗/)).toBeNull();
    expect(screen.queryByText(/今日 AI 分析剩餘/)).toBeNull();
    await act(async () => { onlineManager.setOnline(true); });
    expect(await screen.findByText('斷線期間已儲存的摘要')).toBeTruthy();
    expect(await screen.findByText('FREE 方案 · 今日 AI 分析剩餘 4/5 次')).toBeTruthy();
    expect(usage).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

it('allows a free recheck when the report is still being saved after a timeout', async () => {
  const read = vi.fn().mockResolvedValueOnce(saved('先前的摘要'))
    .mockResolvedValueOnce(saved('先前的摘要')).mockResolvedValue(saved('稍後儲存的摘要'));
  const { view, client } = renderStats(read);
  vi.mocked(api.post).mockRejectedValueOnce({ code: 'ECONNABORTED' });
  try {
    expect(await screen.findByText('先前的摘要')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/無法確認這次分析是否完成/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新讀取報告' }));
    expect(await screen.findByText('稍後儲存的摘要')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

it('keeps the submitted model and its report when a different recommendation arrives mid-analysis', async () => {
  let recommend!: () => void;
  const taskModels = new Promise<{ data: { analysis: string } }>(resolve => {
    recommend = () => resolve({ data: { analysis: 'glm-4.5-flash' } });
  });
  const read = vi.fn().mockResolvedValue(saved('先前的摘要'));
  const { view, client } = renderStats(read, undefined, taskModels, () => saved('另一個模型的摘要'));
  vi.mocked(api.post).mockImplementationOnce(async () => {
    recommend();
    return { data: { ...saved('本次分析的摘要').data.report, model: 'glm-4.7-flash', persisted: true } };
  });
  try {
    expect(await screen.findByText('先前的摘要')).toBeTruthy();
    const selector = screen.getByRole<HTMLSelectElement>('combobox', { name: '分析模型' });
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/ai/analyze-responses',
      expect.objectContaining({ model: 'glm-4.7-flash' }), expect.anything()));
    await waitFor(() => expect(selector.disabled).toBe(false));
    expect.soft(selector.value).toBe('glm-4.7-flash');
    expect(await screen.findByText('本次分析的摘要')).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
    fireEvent.change(selector, { target: { value: 'glm-4.5-flash' } });
    expect(await screen.findByText('另一個模型的摘要')).toBeTruthy();
    fireEvent.change(selector, { target: { value: 'glm-4.7-flash' } });
    expect(await screen.findByText('本次分析的摘要')).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

it('finds a saved fallback after a lost 4.7 response without replacing the selected report', async () => {
  const read45 = vi.fn().mockResolvedValue({ data: {
    generatedAt: '2026-12-02T00:00:00Z',
    report: { ...saved('備援分析摘要').data.report, model: 'glm-4.5-flash', requestedModel: 'glm-4.7-flash' },
  } });
  const { view, client } = renderStats(() => saved('原有的摘要'), undefined, null, read45);
  const wasOnline = onlineManager.isOnline();
  vi.mocked(api.post).mockImplementationOnce(async () => {
    onlineManager.setOnline(false);
    throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
  });
  try {
    expect(await screen.findByText('原有的摘要')).toBeTruthy();
    expect(read45).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    expect(await screen.findByText(/無法確認這次分析是否完成/)).toBeTruthy();
    expect(read45).not.toHaveBeenCalled();
    await act(async () => { onlineManager.setOnline(true); });
    const backup = await screen.findByRole('button', { name: /查看 GLM-4.5-Flash 備援報告/ });
    expect(screen.getByText('原有的摘要')).toBeTruthy();
    expect(screen.queryByText('備援分析摘要')).toBeNull();
    fireEvent.click(backup);
    expect(await screen.findByText('備援分析摘要')).toBeTruthy();
    const selector = screen.getByRole<HTMLSelectElement>('combobox', { name: '分析模型' });
    expect(selector.value).toBe('glm-4.5-flash');
    fireEvent.change(selector, { target: { value: 'glm-4.7-flash' } });
    expect(await screen.findByText('原有的摘要')).toBeTruthy();
    expect(read45).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

it('ignores an unrelated 4.5 report and checks again for a late fallback on free refresh', async () => {
  const read45 = vi.fn().mockResolvedValueOnce({ data: {
    report: { ...saved('自行選用 4.5 的報告').data.report, model: 'glm-4.5-flash' },
  } }).mockResolvedValue({ data: {
    report: { ...saved('稍後完成的備援報告').data.report, model: 'glm-4.5-flash', requestedModel: 'glm-4.7-flash' },
  } });
  const { view, client } = renderStats(() => saved('原有的摘要'), undefined, null, read45);
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 504 } });
  try {
    expect(await screen.findByText('原有的摘要')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    await waitFor(() => expect(read45).toHaveBeenCalledTimes(1));
    const retry = await screen.findByRole('button', { name: '重新讀取報告' });
    expect(screen.queryByRole('button', { name: /查看 GLM-4.5-Flash 備援報告/ })).toBeNull();
    fireEvent.click(retry);
    fireEvent.click(await screen.findByRole('button', { name: /查看 GLM-4.5-Flash 備援報告/ }));
    expect(await screen.findByText('稍後完成的備援報告')).toBeTruthy();
    expect(read45).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

it('does not attribute basic statistics to AI in the summary presentation', async () => {
  const { view, client } = renderStats(() => ({ data: { report: {
    ...saved('樣本不足').data.report, sampleSize: 2, fallbackReason: 'low_sample',
  } } }));
  try {
    fireEvent.click(await screen.findByRole('button', { name: '摘要簡報' }));
    expect.soft(screen.queryByText('AI EXECUTIVE SUMMARY')).toBeNull();
    expect.soft(screen.queryByText(/AI 摘要簡報/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '下一頁' }));
    expect(screen.queryByText(/以下是 AI 從填答中整理/)).toBeNull();
    expect(screen.getByText(/統計摘要簡報 · 2/)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

it('resets long slide content on navigation and keeps the controls outside the scroll area', async () => {
  const { view, client } = renderStats(() => ({ data: { report: {
    ...saved('小螢幕長摘要。'.repeat(75)).data.report,
    keyFindings: Array.from({ length: 10 }, (_, index) => '第' + (index + 1) + '項主要發現'),
  } } }));
  try {
    fireEvent.click(await screen.findByRole('button', { name: '摘要簡報' }));
    const content = () => screen.getByRole('region', { name: '簡報內容' });
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    for (const name of ['關閉摘要簡報', '上一頁', '下一頁']) {
      expect(content().contains(screen.getByRole('button', { name }))).toBe(false);
    }
    content().scrollTop = 475;
    click('下一頁');
    expect(content().scrollTop).toBe(0);
    expect(content().textContent).toContain('第10項主要發現');
    content().scrollTop = 210;
    click('上一頁');
    expect(content().scrollTop).toBe(0);
    click('關閉摘要簡報');
    expect(screen.queryByRole('region', { name: '簡報內容' })).toBeNull();
    click('摘要簡報');
    for (let i = 0; i < 3; i++) click('下一頁');
    click('完成');
    expect(screen.queryByRole('region', { name: '簡報內容' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

it('contains keyboard focus inside the presentation and restores it on Escape', async () => {
  const { view, client } = renderStats(() => saved('鍵盤操作測試'));
  try {
    const opener = await screen.findByRole('button', { name: '摘要簡報' });
    opener.focus();
    fireEvent.click(opener);
    const content = screen.getByRole('region', { name: '簡報內容' });
    const close = screen.getByRole('button', { name: '關閉摘要簡報' });
    const next = screen.getByRole('button', { name: '下一頁' });
    expect(document.activeElement === content).toBe(true);
    expect(screen.getByRole('dialog', { name: '摘要簡報' }).contains(content)).toBe(true);
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement === next).toBe(true);
    fireEvent.keyDown(next, { key: 'Tab' });
    expect(document.activeElement === close).toBe(true);
    fireEvent.click(next);
    const previous = screen.getByRole('button', { name: '上一頁' });
    previous.focus();
    fireEvent.click(previous);
    const firstSlide = screen.getByRole('region', { name: '簡報內容' });
    expect(document.activeElement === firstSlide).toBe(true);
    fireEvent.keyDown(firstSlide, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '摘要簡報' })).toBeNull();
    expect(document.activeElement === opener).toBe(true);
    expect(api.post).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each([
  ['close', 'published', '結案', '確認結案'],
  ['pause', 'published', '下架/暫停', '確認下架'],
  ['publish', 'paused', '重新上架', null],
] as const)('does not replay an offline %s after reconnect', async (action, status, label, confirm) => {
  const { view, client } = renderStats(() => saved('離線問卷'));
  const wasOnline = onlineManager.isOnline();
  vi.mocked(api.post).mockResolvedValue({ data: {} });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  try {
    await screen.findByText('離線問卷');
    act(() => { client.setQueryData(['surveys', 'survey'], { status }); });
    await screen.findByRole('button', { name: label });
    if (confirm) click(label);
    await act(async () => { onlineManager.setOnline(false); });
    await act(async () => { click(confirm ?? label); });
    if (confirm) click('取消');
    await act(async () => { onlineManager.setOnline(true); });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(api.post).not.toHaveBeenCalled();
    expect(await screen.findByText(/目前離線，未送出問卷狀態變更/)).toBeTruthy();

    click(label);
    if (confirm) click(confirm);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/surveys/survey/' + action);
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

it('reads archived reports on demand and offers export without a generation', async()=>{
  const {view,client}=renderStats(()=>saved('目前版本'));
  try {
    const button=await screen.findByRole('button',{name:'歷史版本與下載'});
    expect(screen.queryByText('歷史合成版本')).toBeNull();
    fireEvent.click(button);
    const archive=await screen.findByText('歷史合成版本');
    expect(archive.closest('details')?.textContent).toContain('匯出報告');
    expect(api.post).not.toHaveBeenCalled();
  } finally {view.unmount();client.clear()}
});

it.each([
  ['close', '結案', '確認結案', '問卷已結案'],
  ['pause', '下架/暫停', '確認下架', '問卷已下架／暫停'],
])('does not offer cancellation or another status change after sending %s', async (action, label, confirm, success) => {
  const { view, client } = renderStats(() => saved('等待狀態變更'));
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  vi.mocked(api.post).mockImplementationOnce(async () => {
    await pending;
    return { data: {} };
  });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  try {
    await screen.findByText('等待狀態變更');
    act(() => { client.setQueryData(['surveys', 'survey'], { status: 'published' }); });
    fireEvent.click(await screen.findByRole('button', { name: label }));
    fireEvent.click(button('取消'));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(button(label));
    fireEvent.click(button(confirm));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveys/survey/' + action));
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
    fireEvent.click(button('隱藏進度'));
    expect(button('結案').disabled).toBe(true);
    expect(button('下架/暫停').disabled).toBe(true);
    await act(async () => { finish(); });
    expect(await screen.findByText(success)).toBeTruthy();
    expect(api.post).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
    finish();
  }
});

it.each([
  ['published', '下架/暫停', '確認下架', 409],
  ['paused', '重新上架', null, 409],
  ['published', '結案', '確認結案', 400],
] as const)('refreshes stale status after a rejected %s → %s without replaying the request', async (status, action, confirm, code) => {
  const { view, client, readSurvey } = renderStats(() => saved('狀態衝突'));
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: code, data: { message: '問卷狀態已變更' } } });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  try {
    await screen.findByText('狀態衝突');
    act(() => { client.setQueryData(['surveys', 'survey'], { status }); });
    readSurvey.mockClear().mockImplementationOnce(async () => {
      await pending;
      return { data: { status: 'closed' } };
    });
    fireEvent.click(await screen.findByRole('button', { name: action }));
    if (confirm) fireEvent.click(screen.getByRole('button', { name: confirm }));
    await screen.findByText('問卷狀態已變更');
    expect(readSurvey).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
    await act(async () => { finish(); });
    expect(await screen.findByText(/問卷已結案，已停止收答/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(下架\/暫停|重新上架|結案)$/ })).toBeNull();
    expect(screen.queryByText(/開啟填答頁|編輯問卷資訊/)).toBeNull();
    expect(api.post).toHaveBeenCalledOnce();
  } finally {
    finish();
    view.unmount();
    client.clear();
  }
});

it('allows only a read retry if the status refresh fails after a conflict', async () => {
  const { view, client, readSurvey } = renderStats(() => saved('讀取狀態失敗'));
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409, data: { message: '問卷狀態已變更' } } });
  try {
    await screen.findByText('讀取狀態失敗');
    act(() => { client.setQueryData(['surveys', 'survey'], { status: 'paused' }); });
    readSurvey.mockClear().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { status: 'published' } });
    fireEvent.click(await screen.findByRole('button', { name: '重新上架' }));
    await screen.findByText('問卷狀態已變更');
    expect(readSurvey).toHaveBeenCalledOnce();
    const retry = await screen.findByRole('button', { name: '重新讀取問卷狀態' });
    expect(screen.queryByRole('button', { name: /^(重新上架|結案)$/ })).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: '下架/暫停' })).toBeTruthy();
    expect(readSurvey).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    client.clear();
  }
});

it.each([
  ['published', '結案', '確認結案', { code: 'ECONNABORTED' }, 'closed'],
  ['published', '下架/暫停', '確認下架', { response: { status: 504 } }, 'paused'],
  ['paused', '重新上架', null, { code: 'ERR_NETWORK' }, 'published'],
] as const)('rechecks a lost status response for %s → %s without another write', async (before, label, confirm, error, after) => {
  const { view, client, readSurvey } = renderStats(() => saved('狀態回應遺失'));
  vi.mocked(api.post).mockRejectedValueOnce(error);
  try {
    await screen.findByText('狀態回應遺失');
    client.setQueryData(['surveys', 'mine'], []);
    client.setQueryData(['wallet'], {});
    act(() => { client.setQueryData(['surveys', 'survey'], { status: before }); });
    readSurvey.mockClear().mockResolvedValueOnce({ data: { status: after } });
    fireEvent.click(await screen.findByRole('button', { name: label }));
    if (confirm) fireEvent.click(screen.getByRole('button', { name: confirm }));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(readSurvey).toHaveBeenCalledOnce();
    if (after === 'closed') await screen.findByText(/問卷已結案，已停止收答/);
    else await screen.findByRole('button', { name: after === 'paused' ? '重新上架' : '下架/暫停' });
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
    expect(screen.queryByText(/失敗，請稍後再試/)).toBeNull();
    expect(client.getQueryState(['surveys', 'mine'])?.isInvalidated).toBe(true);
    if (after === 'closed') expect(client.getQueryState(['wallet'])?.isInvalidated).toBe(true);
    expect(api.post).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    client.clear();
  }
});

it('offers a read-only recheck if the first read after a lost status response still shows the old state', async () => {
  const { view, client, readSurvey } = renderStats(() => saved('延遲結案'));
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 500 } });
  try {
    await screen.findByText('延遲結案');
    act(() => { client.setQueryData(['surveys', 'survey'], { status: 'published' }); });
    readSurvey.mockClear().mockResolvedValueOnce({ data: { status: 'published' } })
      .mockResolvedValueOnce({ data: { status: 'closed' } });
    fireEvent.click(await screen.findByRole('button', { name: '結案' }));
    fireEvent.click(screen.getByRole('button', { name: '確認結案' }));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(readSurvey).toHaveBeenCalledOnce();
    const retry = await screen.findByRole('button', { name: '重新讀取問卷狀態' });
    expect(screen.queryByRole('button', { name: /^(確認結案|結案|下架\/暫停)$/ })).toBeNull();
    fireEvent.click(retry);
    await screen.findByText(/問卷已結案，已停止收答/);
    expect(readSurvey).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenCalledOnce();
  } finally {
    view.unmount();
    client.clear();
  }
});
