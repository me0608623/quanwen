import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { serializeDraft } from '@/lib/draft-storage';
import { api } from '@/lib/api';
import { removeToken, setToken } from '@/lib/token';
import { useDraftSync } from './use-draft-sync';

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
afterEach(() => { cleanup(); removeToken(); vi.resetAllMocks(); vi.useRealTimers(); });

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
  expect(api.post).toHaveBeenCalledWith('/editor-drafts/new', { expectedVersion: 2, content: { title: '舊版' } }, expect.anything());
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
