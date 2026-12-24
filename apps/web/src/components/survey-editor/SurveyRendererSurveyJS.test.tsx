import { FILL_PREFIX, OUTBOX_PREFIX, requestResume } from '@/lib/draft-storage';
import { api } from '@/lib/api';
import { removeToken } from '@/lib/token';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurveyRendererSurveyJS } from './SurveyRendererSurveyJS';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

it('submits once on a rapid double click and allows a corrected retry after rejection', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const survey = {
    title: '測試問卷',
    questions: [{ id: 'q1', type: 'text' as const, title: '意見', sortOrder: 0, isRequired: true, options: [] }],
  };
  let rejectFirst!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { rejectFirst = reject; });
  const onSubmit = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
  const form = <SurveyRendererSurveyJS survey={survey} onSubmit={onSubmit} />;
  const { rerender } = render(form);
  const input = screen.getByRole('textbox');
  fireEvent.input(input, { target: { value: '第一次' } });
  const submit = screen.getByRole('button', { name: '送出填答' });
  fireEvent.click(submit);
  rerender(<SurveyRendererSurveyJS survey={survey} onSubmit={onSubmit} submitting={false} />);
  fireEvent.click(screen.getByRole('button', { name: '送出填答' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenCalledWith([{ questionId: 'q1', textAnswer: '第一次' }]);

  await act(async () => { rejectFirst(new Error('稍後重試')); });
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('第一次');
  fireEvent.input(screen.getByRole('textbox'), { target: { value: '已更新' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出填答' })); });
  expect(onSubmit).toHaveBeenCalledTimes(2);
  expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: 'q1', textAnswer: '已更新' }]);
  expect(screen.queryByRole('button', { name: '送出填答' })).toBeNull();
});

const form = {
  id: 'resume', recoveryId: 'scope', startToken: 'original', title: '續答',
  questions: [{ id: 'q1', type: 'text' as const, title: '意見', sortOrder: 0, isRequired: true, options: [] }],
};
function enter(value: string) {
  fireEvent.input(screen.getByRole('textbox'), { target: { value } });
}
function setup() {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
}

it('keeps edits offline, restores the previous page and original timer, and clears only after receipt', async () => {
  setup();
  const survey = { ...form, questions: [...form.questions, {
    ...form.questions[0], id: 'q2', title: '第二題', sortOrder: 1, config: { sectionBreak: { name: '第二頁' } },
  }] };
  const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  const submit = vi.fn().mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(undefined);
  const first = render(<SurveyRendererSurveyJS survey={survey} onSubmit={submit} />);
  enter('第一頁答案');
  fireEvent.click(screen.getByRole('button', { name: '下一頁' }));
  online.mockReturnValue(false);
  fireEvent(window, new Event('offline'));
  enter('連線中斷時修改');
  fireEvent.click(await screen.findByRole('button', { name: /離線中/ }, { timeout: 3500 }));
  expect(submit).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  expect(submit).not.toHaveBeenCalled();
  await screen.findByRole('button', { name: '送出填答' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出填答' })); });
  expect(submit).toHaveBeenCalledTimes(1);
  first.unmount();
  render(<SurveyRendererSurveyJS survey={{ ...survey, startToken: 'new' }} onSubmit={submit} />);
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '繼續填答' }));
  expect(screen.getByDisplayValue('連線中斷時修改')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出填答' })); });
  expect(submit.mock.calls[1]).toEqual(submit.mock.calls[0]);
  expect(submit.mock.calls[1][0]).toHaveLength(2);
  expect(submit.mock.calls[1][1].startToken).toBe('original');
  expect(sessionStorage.getItem('qw_fill_v1:resume')).toBeNull();
});

it.each(['account', 'expired', 'sign-out', 'discard'])('does not reapply answers after %s', (reason) => {
  setup();
  const first = render(<SurveyRendererSurveyJS survey={form} onSubmit={vi.fn()} />);
  enter('舊答案');
  first.unmount();
  if (reason === 'expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 7200001);
  if (reason === 'sign-out') removeToken();
  const survey = reason === 'account' ? { ...form, recoveryId: 'different' } : form;
  render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} />);
  if (reason === 'discard') fireEvent.click(screen.getByRole('button', { name: '重新填寫' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  expect(screen.queryByText('繼續填答')).toBeNull();
  expect(sessionStorage.getItem('qw_fill_v1:resume')).toBeNull();
});

it('never stores encrypted answers, even alongside recoverable answers', () => {
  setup();
  const survey = { ...form, questions: [...form.questions, {
    ...form.questions[0], id: 'q2', title: '個資', sortOrder: 1, config: { encrypted: true },
  }] };
  render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} />);
  const [first, second] = screen.getAllByRole('textbox');
  fireEvent.input(first, { target: { value: '可保留' } });
  fireEvent.input(second, { target: { value: '不得保留' } });
  const raw = sessionStorage.getItem('qw_fill_v1:resume');
  expect(raw).toContain('可保留');
  expect(raw).not.toContain('不得保留');
});

it('keeps the live form usable when browser storage is blocked', async () => {
  setup();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  const submit = vi.fn().mockResolvedValue(undefined);
  render(<SurveyRendererSurveyJS survey={form} onSubmit={submit} />);
  enter('測試');
  expect(screen.getByText(/無法暫存/)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '送出填答' })); });
  expect(submit).toHaveBeenCalledTimes(1);
});

it('preserves the next respondent’s draft when a late submission succeeds', async () => {
  setup();
  let complete!: () => void;
  const pending = new Promise<void>(resolve => { complete = resolve; });
  const submit = vi.fn().mockReturnValue(pending);
  const first = render(<SurveyRendererSurveyJS survey={form} onSubmit={submit} />);
  enter('已送出的答案');
  fireEvent.click(screen.getByRole('button', { name: '送出填答' }));
  expect(submit).toHaveBeenCalledTimes(1);
  first.unmount();

  const survey = { ...form, recoveryId: 'new-respondent' };
  const next = render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} />);
  enter('新填答者的答案');
  await act(async () => { complete(); });
  next.unmount();
  render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '繼續填答' }));
  expect(screen.getByDisplayValue('新填答者的答案')).toBeTruthy();
});

it('restores a cloud draft and confirms its final edit before submitting with the original timer', async () => {
  setup();
  const snapshot = { answers: { q1: '另一台裝置' }, startedAt: new Date().toISOString(), startToken: 'old' };
  const request = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { revision: 'first', snapshot } })
    .mockImplementationOnce(async (_, data) => ({ data } as never));
  const submit = vi.fn().mockResolvedValue(undefined);
  const survey = { ...form, fillSync: true, questions: [...form.questions, {
    ...form.questions[0], id: 'q2', title: '機密', sortOrder: 1, config: { encrypted: true },
  }] };
  const duplicate = vi.fn();
  render(<SurveyRendererSurveyJS survey={survey} onSubmit={submit} onAlreadySubmitted={duplicate} />);
  fireEvent.click(await screen.findByRole('button', { name: '繼續填答' }));
  const original = screen.getByDisplayValue('另一台裝置');
  fireEvent.input(original, { target: { value: '最後修改' } });
  fireEvent.input(screen.getAllByRole('textbox')[1], { target: { value: '只在交卷時傳送' } });
  fireEvent.click(screen.getByRole('button', { name: '送出填答' }));
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  const save = request.mock.calls[1][1] as { revision: string };
  expect(save).toMatchObject({ op: 'save', base: 'first', snapshot: { answers: { q1: '最後修改' } } });
  expect(JSON.stringify(save)).not.toContain('只在交卷時傳送');
  expect(submit.mock.calls[0][1]).toMatchObject({
    startToken: 'old', draft: { scope: 'scope', revision: save.revision },
  });
  expect(request.mock.calls[0][0]).toBe('/tasks/resume/draft');
  expect(duplicate).not.toHaveBeenCalled();
  expect(screen.queryByText(/已經填過/)).toBeNull();
});

it('opens a selected list entry at the saved page without skipping normal prompts on later visits', async () => {
  setup();
  const snapshot = { answers: { q1: '第一題' }, startedAt: new Date().toISOString(), page: 'section-q2' };
  vi.spyOn(api, 'post').mockResolvedValue({ data: { revision: 'saved', snapshot } });
  const survey = { ...form, fillSync: true, questions: [...form.questions, {
    ...form.questions[0], id: 'q2', title: '續答位置', sortOrder: 1, config: { sectionBreak: { name: '第二頁' } },
  }] };
  const submit = vi.fn();
  requestResume(form.id, false);
  const first = render(<SurveyRendererSurveyJS survey={survey} onSubmit={submit} />);
  expect(await screen.findByRole('textbox', { name: /續答位置/ })).toBeTruthy();
  expect(screen.queryByText('繼續填答')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
  first.unmount();
  render(<SurveyRendererSurveyJS survey={survey} onSubmit={submit} />);
  expect(await screen.findByRole('button', { name: '繼續填答' })).toBeTruthy();
});

it('leaves the editable form when another tab confirms a submission', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const request = vi.spyOn(api, 'post').mockResolvedValueOnce({ data: { revision: null, snapshot: null } })
    .mockResolvedValueOnce({ data: { submitted: true } });
  const onSubmit = vi.fn();
  const onAlreadySubmitted = vi.fn();
  render(<SurveyRendererSurveyJS survey={{ ...form, fillSync: true }}
    onSubmit={onSubmit} onAlreadySubmitted={onAlreadySubmitted} />);
  await screen.findByRole('textbox');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'qw_fill_update:scope', newValue: 'submitted' })); });
  await waitFor(() => expect(onAlreadySubmitted).toHaveBeenCalledOnce());
  expect(request.mock.calls.map(([, body]) => (body as { op: string }).op)).toEqual(['read', 'read']);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
});

it.each(['saved', 'cleared'])('does not reimport rejected tab answers after choosing a %s cloud draft', async state => {
  setup();
  const legacy = render(<SurveyRendererSurveyJS survey={form} onSubmit={vi.fn()} />);
  enter('已放棄的舊答案');
  legacy.unmount();
  const snapshot = state === 'saved' ? { answers: { q1: '雲端答案' }, startedAt: new Date().toISOString() } : null;
  const request = vi.spyOn(api, 'post').mockResolvedValue({ data: { revision: 'new', snapshot } });
  const survey = { ...form, fillSync: true };
  const first = render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '使用雲端版本' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(snapshot?.answers.q1 ?? '');
  first.unmount();

  render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} />);
  await waitFor(() => expect(screen.queryByText(/正在確認雲端草稿/)).toBeNull());
  expect(screen.queryByText('其他分頁或裝置已更新草稿')).toBeNull();
  if (snapshot) fireEvent.click(screen.getByRole('button', { name: '繼續填答' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(snapshot?.answers.q1 ?? '');
  expect(request.mock.calls.map(([, body]) => (body as { op: string }).op)).toEqual(['read', 'read']);
});

it('preserves replacement drafts written while the cloud conflict prompt is open', async () => {
  setup();
  const tabKey = FILL_PREFIX + form.id;
  const queueKey = OUTBOX_PREFIX + form.recoveryId;
  const snapshot = { startedAt: new Date().toISOString(), answers: { q1: '原答案' }, time: Date.now() };
  sessionStorage.setItem(tabKey, JSON.stringify({ ...snapshot, scope: form.recoveryId }));
  vi.spyOn(api, 'post').mockResolvedValue({ data: { revision: 'new', snapshot: null } });
  render(<SurveyRendererSurveyJS survey={{ ...form, fillSync: true }} onSubmit={vi.fn()} />);
  const choose = await screen.findByRole('button', { name: '使用雲端版本' });
  const replacement = JSON.stringify({ ...snapshot, scope: 'another-respondent' });
  const sibling = JSON.stringify({ ...JSON.parse(localStorage.getItem(queueKey)!), revision: 'sibling' });
  sessionStorage.setItem(tabKey, replacement);
  localStorage.setItem(queueKey, sibling);
  fireEvent.click(choose);
  expect(sessionStorage.getItem(tabKey)).toBe(replacement);
  expect(localStorage.getItem(queueKey)).toBe(sibling);
});

it.each([true, false])('renders the question image once alongside choices (preview=%s)', async preview => {
  setup();
  const survey = {
    title: '題圖測試',
    questions: [{
      id: 'q1', type: 'single_choice' as const, title: '選擇地點', sortOrder: 0, isRequired: true,
      imageUrl: '/uploads/map.png',
      options: [{ id: 'a', label: '北站', sortOrder: 0 }, { id: 'b', label: '南站', sortOrder: 1 }],
    }],
  };
  const submit = vi.fn().mockResolvedValue(undefined);
  render(<SurveyRendererSurveyJS survey={survey} preview={preview} onSubmit={submit} />);
  const image = screen.getByRole('img', { name: /選擇地點/ });
  expect(image.getAttribute('src')).toMatch(/\/uploads\/map\.png$/);
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(image.closest('.sd-question')?.textContent).toContain('北站');
  fireEvent.click(screen.getByText('北站'));
  expect(screen.getAllByRole('img', { name: /選擇地點/ })).toHaveLength(1);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: preview ? '完成預覽' : '送出填答' })); });
  expect(submit).toHaveBeenCalledExactlyOnceWith([{ questionId: 'q1', selectedOptionIds: ['a'] }]);
});

it('hides and restores the question image with its branch without adding progress items', async () => {
  setup();
  const survey = {
    title: '跳題測試',
    questions: [{
      id: 'gate', type: 'single_choice' as const, title: '路線', sortOrder: 0, isRequired: true,
      options: [{ id: 'show', label: '看圖', sortOrder: 0 }, { id: 'skip', label: '跳過', sortOrder: 1 }],
      config: { skipLogic: [{ selectedOptionId: 'skip', skipToQuestionIndex: 2 }] },
    }, {
      ...form.questions[0], id: 'map', sortOrder: 1, title: '描述地圖', imageUrl: '/uploads/map.png',
    }, { ...form.questions[0], sortOrder: 2 }],
  };
  const ready = vi.fn();
  render(<SurveyRendererSurveyJS survey={survey} onSubmit={vi.fn()} onModelReady={ready} />);
  const model = ready.mock.calls[0][0];
  expect(model.getProgressInfo().questionCount).toBe(3);
  expect(screen.getAllByRole('img', { name: /描述地圖/ })).toHaveLength(1);
  fireEvent.click(screen.getByText('跳過'));
  // SurveyJS removes the previous question after its exit transition. Check
  // actual DOM removal and the model together, without repeated role scans.
  const checkBranch = (count: number, images: number) => waitFor(() => {
    expect(model.getProgressInfo().questionCount).toBe(count);
    expect(document.querySelectorAll('img.qw-question-image')).toHaveLength(images);
  }, { timeout: 5000 });
  await checkBranch(2, 0);
  fireEvent.click(screen.getByText('看圖'));
  await checkBranch(3, 1);
  expect(screen.getByRole('img', { name: /描述地圖/ }).getAttribute('src')).toMatch(/\/uploads\/map\.png$/);
});
