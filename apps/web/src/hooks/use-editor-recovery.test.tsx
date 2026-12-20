import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { draftKey } from '@/lib/draft-storage';
import { removeToken, setToken } from '@/lib/token';
import type { SurveyQuestion } from './use-surveys';
import { useEditorRecovery } from './use-editor-recovery';

vi.mock('./use-draft-sync', () => ({ useDraftSync: () => ({ saved: vi.fn() }) }));
vi.mock('./use-auth', () => ({ useMe: () => ({ data: { id: 'one' } }) }));

const key = draftKey('one', 'new');
let save: () => boolean;

function Form({ revision = '1', scope = 'new' }: { revision?: string; scope?: string }) {
  const [data, set] = useState({ title: '', questions: [] as SurveyQuestion[] });
  const recovery = useEditorRecovery({ scope, revision, value: data, apply: set });
  useEffect(() => { save = recovery.saved; });
  return <>
    {recovery.controls}
    <input aria-label="標題" value={data.title} onChange={e => set({ ...data, title: e.target.value })} />
    <button onClick={() => set({ ...data, questions: [...data.questions, {
      title: 'A', type: 'single_choice', isRequired: true, sortOrder: data.questions.length,
    }] })}>新增 {data.questions.length}</button>
  </>;
}

const title = () => screen.getByLabelText('標題') as HTMLInputElement;
const edit = (value: string) => fireEvent.change(title(), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByText(name));
const tick = () => act(() => { vi.advanceTimersByTime(400); });

beforeEach(() => {
  vi.useFakeTimers();
  setToken('session', 'one');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  removeToken();
  sessionStorage.clear();
});

it('coalesces typing, keeps native text undo, handles structural undo and clears redo after edits', () => {
  render(<Form />);
  title().focus();
  edit('A'); edit('AB');
  fireEvent.keyDown(title(), { ctrlKey: true, key: 'z' });
  expect(title().value).toBe('AB');
  click('新增 0');
  click('復原');
  expect(screen.getByText('新增 0')).toBeTruthy();
  fireEvent.keyDown(window, { ctrlKey: true, key: 'z' });
  expect(title().value).toBe('');
  fireEvent.keyDown(window, { metaKey: true, shiftKey: true, key: 'Z' });
  expect(title().value).toBe('AB');
  edit('C');
  expect((screen.getByText('重做') as HTMLButtonElement).disabled).toBe(true);
});

it('flushes on exit and offers explicit recovery with a version warning, then clears on save', () => {
  const first = render(<Form />);
  edit('草稿');
  click('新增 0');
  expect(sessionStorage.getItem(key)).toBeNull();
  first.unmount();
  expect(sessionStorage.getItem(key)).toContain('草稿');
  render(<Form revision="2" />);
  expect(title().value).toBe('');
  expect(screen.getByText(/伺服器版本已變更/)).toBeTruthy();
  click('還原暫存');
  expect(title().value).toBe('草稿');
  expect(screen.getByText('新增 1')).toBeTruthy();
  tick();
  act(() => { expect(save()).toBe(true); });
  tick();
  expect(sessionStorage.getItem(key)).toBeNull();
});

it('retains edits made during a save and supports discard', () => {
  const first = render(<Form />);
  edit('old');
  const delayed = save;
  edit('new');
  expect(delayed()).toBe(false);
  tick();
  first.unmount();
  render(<Form />);
  click('捨棄暫存');
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(title().value).toBe('');
});

it.each(['logout', 'switch'])('does not re-create a pending write following %s', mode => {
  sessionStorage.setItem('unrelated', 'ok');
  render(<Form />);
  edit('private');
  tick();
  expect(sessionStorage.getItem(key)).toContain('private');
  edit('private 2');
  if (mode === 'logout') removeToken();
  else setToken('other', 'two');
  tick();
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(sessionStorage.getItem('unrelated')).toBe('ok');
});

it('ignores expired and unrelated backups, reports storage failure without disabling undo', () => {
  sessionStorage.setItem(key, JSON.stringify({ content: { title: 'old', questions: [] }, savedAt: Date.now() - 86400001 }));
  sessionStorage.setItem(draftKey('two','new'), 'other');
  render(<Form />);
  expect(screen.queryByText('還原暫存')).toBeNull();
  expect(sessionStorage.getItem(key)).toBeNull();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  edit('work');
  tick();
  expect(screen.getByText(/暫存失敗/)).toBeTruthy();
  click('復原');
  expect(title().value).toBe('');
});

it('flushes a mobile background transition before the debounce timer', () => {
  render(<Form />);
  edit('待保存的手機編輯');
  expect(sessionStorage.getItem(key)).toBeNull();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  fireEvent(document, new Event('visibilitychange'));
  expect(sessionStorage.getItem(key)).toContain('待保存的手機編輯');
});
