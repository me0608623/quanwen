import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { draftKey, serializeDraft } from '@/lib/draft-storage';
import { api } from '@/lib/api';
import { removeToken, setToken } from '@/lib/token';
import { useEditorRecovery } from './use-editor-recovery';
import { useDraftSync } from './use-draft-sync';

vi.mock('./use-auth', () => ({ useMe: () => ({ data: { id: 'one' } }) }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
const head = { version: 2, title: '最新', savedAt: new Date().toISOString(), committed: false };
const listing = { versions: [head, { ...head, version: 1, title: '舊版' }] };
let manual: () => Promise<unknown>;
function Form({ structured = false }: { structured?: boolean }) {
  const [title, setTitle] = useState('');
  const remote = useDraftSync<{ title: string }>({
    owner: 'one', scope: 'new', json: serializeDraft(structured ? { title, questions: [{ id: 1, title: '題目' }] } : { title }), edited: !!title, pending: false,
    apply: data => setTitle(data.title), clearLocal: () => {},
  });
  useEffect(() => { manual = remote.prepareSave; });
  return <>{remote.controls}<input aria-label="標題" value={title} onChange={e => setTitle(e.target.value)} /></>;
}
const tick = async (ms = 1) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const edit = (value: string) => fireEvent.change(screen.getByLabelText('標題'), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByText(name));
beforeEach(() => {
  vi.useFakeTimers();
  setToken('a', 'one');
  vi.mocked(api.post).mockResolvedValue({ data: { ...head, version: 3 } });
});
afterEach(() => { cleanup(); removeToken(); vi.restoreAllMocks(); vi.resetAllMocks(); vi.useRealTimers(); });

it('pauses when another device has a draft and restores a past version as a new head', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: structuredClone(listing) })
    .mockResolvedValueOnce({ data: { content: { title: '最新' } } })
    .mockResolvedValueOnce({ data: { content: { title: '舊版' } } });
  render(<Form />);
  await tick();
  edit('本機');
  await tick(2000);
  expect(api.post).not.toHaveBeenCalled();
  click('繼續最新草稿');
  await tick();
  expect(screen.getByDisplayValue('最新')).toBeTruthy();
  click('版本紀錄');
  fireEvent.change(screen.getByLabelText('選擇草稿版本'), { target: { value: '1' } });
  click('還原此版本');
  await tick();
  await tick(1600);
  expect(api.post).toHaveBeenCalledWith('/editor-drafts/new', { expectedVersion: 2, expectedCommitted: false, content: { title: '舊版' } }, expect.anything());
  await act(async () => { expect(await manual()).toMatchObject({ editorVersion: 3 }); });
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('stops on a conflict, fetches the winner, and cannot write under another account', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } }).mockResolvedValueOnce({ data: listing });
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 409 } });
  render(<Form />);
  await tick();
  edit('落後');
  await tick(1500);
  expect(screen.getByRole('alert').textContent).toContain('已暫停同步');
  click('保留目前內容');
  setToken('b', 'other');
  await tick(1800);
  expect(api.post).toHaveBeenCalledTimes(1);
  await expect(manual()).rejects.toThrow();
});

it('does not append a version just because JSONB returned reordered keys on another device', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: structuredClone(listing) })
    .mockResolvedValueOnce({ data: { content: { title: '最新', questions: [{ title: '題目', id: 1 }] } } });
  render(<Form structured />);
  await tick();
  click('繼續最新草稿');
  await tick();
  await tick(2100);
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByText('已同步 · 第 2 版')).toBeTruthy();
  expect(serializeDraft({ questions: [1, 2] })).not.toBe(serializeDraft({ questions: [2, 1] }));
});

it('retries the newest offline edit without conflicting with its own unchanged head', async () => {
  const prior = { versions: [{ ...head, version: 1, committed: true }] };
  vi.mocked(api.get).mockResolvedValueOnce({ data: structuredClone(prior) })
    .mockResolvedValueOnce({ data: structuredClone(listing) });
  vi.mocked(api.post).mockResolvedValueOnce({ data: head }).mockRejectedValueOnce(new Error('offline'));
  render(<Form />);
  await tick();
  edit('最新');
  await tick(1400);
  edit('未收到');
  await tick(1400);
  expect(screen.getByText('立即重試')).toBeTruthy();
  edit('最後編輯');
  fireEvent(window, new Event('online'));
  await tick();
  await tick(1500);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.post).toHaveBeenLastCalledWith('/editor-drafts/new', expect.objectContaining({
    expectedVersion: 2, expectedCommitted: false, content: { title: '最後編輯' },
  }), expect.anything());
  expect(screen.getByText('已同步 · 第 3 版')).toBeTruthy();
});

it('reconciles a lost POST response without duplicating a committed network write', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } })
    .mockResolvedValueOnce({ data: { versions: [{ ...head, version: 1 }] } })
    .mockResolvedValueOnce({ data: { content: { title: '伺服器已收' } } });
  vi.mocked(api.post).mockRejectedValueOnce(new Error('timeout'));
  render(<Form />);
  await tick();
  edit('伺服器已收');
  await tick(1500);
  click('立即重試');
  await tick();
  await tick(3000);
  expect(screen.getByText('已同步 · 第 1 版')).toBeTruthy();
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('pauses instead of reusing the version of a different device after a lost response', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } })
    .mockResolvedValueOnce({ data: { versions: [{ ...head, version: 1 }] } })
    .mockResolvedValueOnce({ data: { content: { title: '手機' } } });
  vi.mocked(api.post).mockRejectedValueOnce(new Error('timeout'));
  render(<Form />);
  await tick();
  edit('桌面');
  await tick(1500);
  click('立即重試');
  await tick();
  expect(screen.getByRole('alert').textContent).toContain('暫停同步');
  expect(screen.getByDisplayValue('桌面')).toBeTruthy();
  await tick(2000);
  expect(api.post).toHaveBeenCalledTimes(1);
});

it('does not replace input typed while a previous version is loading', async () => {
  let finish!: () => void;
  vi.mocked(api.get).mockResolvedValueOnce({ data: structuredClone(listing) })
    .mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: { content: { title: '舊資料' } } });
    }));
  render(<Form />);
  await tick();
  click('繼續最新草稿');
  edit('剛輸入的內容');
  await act(async () => { finish(); });
  expect(screen.getByText(/讀取期間有新的編輯/)).toBeTruthy();
  expect(screen.getByDisplayValue('剛輸入的內容')).toBeTruthy();
  expect(api.post).not.toHaveBeenCalled();
});

it('waits offline, then sends only the last edit on reconnect', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } });
  vi.mocked(api.post).mockResolvedValueOnce({ data: { ...head, version: 1 } });
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  render(<Form />);
  edit('第一段');
  await tick(21000);
  edit('最後一段');
  expect(screen.getByText(/離線中/)).toBeTruthy();
  expect(api.get).not.toHaveBeenCalled();
  expect(api.post).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  await tick();
  await tick(1800);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(screen.getByText('已同步 · 第 1 版')).toBeTruthy();
});

it('does not repeatedly send an oversized draft and retries after it is edited', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } });
  vi.mocked(api.post).mockRejectedValueOnce({ response: { status: 413 } })
    .mockResolvedValueOnce({ data: { ...head, version: 1 } });
  render(<Form />);
  await tick();
  edit('過大');
  await tick(1400);
  expect(screen.getByText(/大小超出限制/)).toBeTruthy();
  await tick(50000);
  expect(api.post).toHaveBeenCalledTimes(1);
  edit('縮小');
  await tick(1400);
  expect(screen.getByText('已同步 · 第 1 版')).toBeTruthy();
});

it.each(['quick', 'slow', 'failed'])('keeps typing during a %s manual save on the correct draft revision', async mode => {
  const first = '2026-01-01T00:00:00.000Z';
  const next = '2026-01-01T00:01:00.000Z';
  vi.mocked(api.get).mockResolvedValueOnce({ data: { revision: first, versions: [] } });
  vi.mocked(api.post).mockResolvedValueOnce({ data: { ...head, version: 1 } })
    .mockResolvedValueOnce({ data: head });
  const form = renderHook(({ title, revision }) => useEditorRecovery({
    scope: 'existing', revision, dirty: !!title, value: { title, questions: [] }, apply: vi.fn(),
  }), { initialProps: { title: '', revision: first } });
  await tick();
  form.rerender({ title: '第一版', revision: first });
  const saving = form.result.current;
  await act(async () => {
    expect(await saving.prepareSave()).toEqual({ editorRevision: first, editorVersion: 1 });
  });
  form.rerender({ title: '第二版', revision: first });
  if (mode !== 'quick') {
    await tick(2000);
    expect(api.post).toHaveBeenCalledTimes(1);
  }
  const committed = mode !== 'failed';
  const revision = committed ? next : first;
  act(() => {
    if (committed) expect(saving.saved(next)).toBe(false);
    else saving.failed({ response: { status: 500 } });
  });
  form.rerender({ title: '第二版', revision });
  await tick(1500);
  expect(api.post).toHaveBeenCalledTimes(2);
  expect(api.post).toHaveBeenLastCalledWith('/editor-drafts/existing', {
    expectedVersion: 1, expectedCommitted: committed, revision, content: { title: '第二版', questions: [] },
  }, expect.anything());
  expect(JSON.parse(sessionStorage.getItem(draftKey('one', 'existing'))!)).toMatchObject({
    revision, content: { title: '第二版' },
  });
  // A different tab's background refresh must not silently authorize overwriting it.
  form.rerender({ title: '第二版', revision: '2026-01-01T00:02:00.000Z' });
  await act(async () => {
    expect(await form.result.current.prepareSave()).toEqual({ editorVersion: 2, editorRevision: revision });
  });
});

it('keeps an autosynced version editable when manual save is attempted offline', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } });
  vi.mocked(api.post).mockResolvedValueOnce({ data: { ...head, version: 1 } })
    .mockResolvedValueOnce({ data: head });
  render(<Form />);
  await tick();
  edit('已同步');
  await tick(1500);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  fireEvent(window, new Event('offline'));
  await act(async () => { await expect(manual()).rejects.toThrow(); });
  edit('後續修改');
  await tick(1600);
  expect(api.post).toHaveBeenCalledTimes(1);
  online.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  await tick(1500);
  expect(api.post).toHaveBeenLastCalledWith('/editor-drafts/new', expect.objectContaining({
    expectedVersion: 1, expectedCommitted: false, content: { title: '後續修改' },
  }), expect.anything());
  expect(screen.getByText('已同步 · 第 2 版')).toBeTruthy();
});

it('does not commit an outdated new survey if its contents changed while syncing', async () => {
  vi.mocked(api.get).mockResolvedValueOnce({ data: { versions: [] } });
  let finish!: () => void;
  vi.mocked(api.post).mockImplementationOnce(async () => {
    await new Promise<void>(resolve => { finish = resolve; });
    return { data: { ...head, version: 1 } };
  }).mockResolvedValueOnce({ data: head });
  render(<Form />);
  await tick();
  edit('初版');
  let saving!: Promise<unknown>;
  await act(async () => { saving = manual(); });
  edit('同步中更新');
  await act(async () => {
    finish();
    await expect(saving).rejects.toThrow();
  });
  await tick(1600);
  expect(api.post).toHaveBeenLastCalledWith('/editor-drafts/new', expect.objectContaining({
    expectedVersion: 1, expectedCommitted: false, content: { title: '同步中更新' },
  }), expect.anything());
  await act(async () => { expect(await manual()).toMatchObject({ editorVersion: 2 }); });
  expect(api.post).toHaveBeenCalledTimes(2);
});
