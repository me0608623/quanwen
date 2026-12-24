import { SESSION_OWNER } from './session-owner';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { OUTBOX_PREFIX, clearEditorDrafts } from './draft-storage';
import { FillSync } from './fill-sync';

vi.mock('./api', () => ({ api: { post: vi.fn() } }));
const post = vi.mocked(api.post);
const scope = 'revision-a';
const snapshot = { startedAt: new Date().toISOString(), startToken: 'original', page: 'p2', answers: { q: '離線編輯' } };
const stop: (() => void)[] = [];
function open() {
  const sync = new FillSync('example', scope, 'guest');
  stop.push(sync.start());
  return sync;
}
const ready = (s: FillSync, phase = 'editing') => vi.waitFor(() => expect(s.view().phase).toBe(phase));
const empty = { data: { snapshot: null, revision: null } };

afterEach(() => {
  stop.splice(0).forEach(fn => fn());
  vi.restoreAllMocks();
  vi.resetAllMocks();
  localStorage.clear();
});

it('recovers after offline tab close, retries only the draft, and preserves the server timer', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  post.mockResolvedValueOnce(empty);
  const first = open();
  await ready(first);
  first.change(snapshot);
  expect(first.view().status).toBe('local');
  await first.flush();
  expect(post).toHaveBeenCalledTimes(1);
  stop.pop()!();
  online.mockReturnValue(true);
  post.mockResolvedValueOnce(empty).mockImplementationOnce(async (_, data) => ({ data } as never));
  const second = open();
  await ready(second, 'choose');
  expect(second.choose('local')).toEqual(snapshot);
  expect(post.mock.calls.every(([url]) => url === '/public/tasks/example/draft')).toBe(true);
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
  expect(await second.beforeSubmit()).toEqual({ scope, revision: expect.any(String) });
});

it('never overwrites the other device without an explicit choice', async () => {
  const cloud = { ...snapshot, answers: { q: '來自手機' } };
  post.mockResolvedValueOnce(empty).mockRejectedValueOnce({ response: { status: 412 } })
    .mockResolvedValueOnce({ data: { revision: 'phone', snapshot: cloud } });
  const s = open();
  await ready(s);
  s.change(snapshot);
  await s.flush();
  expect(s.view().phase).toBe('conflict');
  expect(await s.beforeSubmit()).toBeNull();
  expect(s.choose('remote')).toEqual(cloud);
  expect(await s.beforeSubmit()).toEqual({ scope, revision: 'phone' });
  expect(post).toHaveBeenCalledTimes(3);
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
});

it('writes edits made during a save with the preceding receipt as their base', async () => {
  let release!: () => void;
  post.mockResolvedValueOnce(empty).mockImplementationOnce((_, data) => new Promise(resolve => {
    release = () => resolve({ data } as never);
  })).mockImplementationOnce(async (_, data) => ({ data } as never));
  const s = open();
  await ready(s);
  s.change(snapshot);
  const syncing = s.flush();
  s.change({ ...snapshot, answers: { q: '最新' } });
  release();
  await syncing;
  expect(post.mock.calls[2][1]).toMatchObject({
    base: (post.mock.calls[1][1] as { revision: string }).revision, snapshot: { answers: { q: '最新' } },
  });
  expect(s.view().status).toBe('saved');
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
});

it('detects a receipt on reconnect and never automatically submits', async () => {
  post.mockResolvedValueOnce(empty).mockRejectedValueOnce(new Error('disconnected'))
    .mockResolvedValueOnce({ data: { submitted: true } });
  const s = open();
  await ready(s);
  s.change(snapshot);
  await s.flush();
  expect(s.view().status).toBe('local');
  window.dispatchEvent(new Event('online'));
  await ready(s, 'submitted');
  expect(await s.beforeSubmit()).toBeNull();
  expect(post.mock.calls.every(([url]) => url.endsWith('/draft'))).toBe(true);
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
});

it('discards with a guarded empty revision and keeps other identities separate', async () => {
  localStorage.setItem(OUTBOX_PREFIX + 'other', JSON.stringify({ time: Date.now(), snapshot }));
  post.mockResolvedValueOnce({ data: { revision: 'old', snapshot } })
    .mockImplementationOnce(async (_, data) => ({ data } as never));
  const s = open();
  await ready(s, 'choose');
  expect(s.choose('discard')).toBeNull();
  await s.flush();
  expect(post.mock.calls[1][1]).toMatchObject({ op: 'save', base: 'old', snapshot: null });
  expect(s.view().hasAnswers).toBe(false);
  expect(localStorage.getItem(OUTBOX_PREFIX + 'other')).toBeTruthy();
});

it('asks which copy to retain when another device erased the draft before submission', async () => {
  post.mockResolvedValueOnce({ data: { revision: 'old', snapshot } })
    .mockResolvedValueOnce({ data: { revision: 'cleared', snapshot: null } });
  const s = open();
  await ready(s, 'choose');
  s.choose('local');
  s.submitFailed({ response: { status: 412 } });
  await ready(s, 'conflict');
  expect(s.choose('remote')).toBeNull();
  expect(s.view().hasAnswers).toBe(false);
});

it.each(['another tab', 'sign-out', 'offline'])('updates only its own queued revision on a late receipt after %s', async reason => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  let release!: () => void;
  post.mockResolvedValueOnce(empty).mockResolvedValueOnce(empty)
    .mockImplementationOnce((_, data) => new Promise(resolve => {
      release = () => resolve({ data } as never);
    }));
  const first = open();
  const second = open();
  await Promise.all([ready(first), ready(second)]);
  first.change(snapshot);
  const saving = first.flush();
  first.change({ ...snapshot, answers: { q: '第一個分頁的修改' } });
  online.mockReturnValue(false);
  if (reason === 'another tab') second.change({ ...snapshot, answers: { q: '第二個分頁的離線答案' } });
  else if (reason === 'sign-out') clearEditorDrafts();
  const key = OUTBOX_PREFIX + scope;
  const expected = localStorage.getItem(key);
  if (reason === 'another tab') expect(expected).toContain('第二個分頁的離線答案');
  else if (reason === 'sign-out') expect(expected).toBeNull();

  release();
  await saving;
  if (reason === 'offline') {
    const queued = JSON.parse(expected!);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ...queued, base: queued.previous, previous: undefined });
    expect(first.view().status).toBe('local');
  } else {
    expect(localStorage.getItem(key)).toBe(expected);
    expect(first.view().status).toBe('failed');
  }
});

it('does not recreate an outbox cleared while checking a lost receipt', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const key = OUTBOX_PREFIX + scope;
  localStorage.setItem(key, JSON.stringify({
    id: 'example', scope, revision: 'next', base: null, previous: 'sent', time: Date.now(), snapshot,
  }));
  post.mockResolvedValueOnce({ data: { revision: 'sent', snapshot } });
  const sync = open();
  clearEditorDrafts();
  await ready(sync, 'choose');
  expect(localStorage.getItem(key)).toBeNull();
  expect(sync.view().status).toBe('failed');
});

const notify = (revision: string, owner = scope) => window.dispatchEvent(new StorageEvent('storage', {
  key: 'qw_fill_update:' + owner, newValue: revision,
}));

it('defers to an explicit choice after a sibling saves, and only closes on a verified receipt', async () => {
  const cloud = { ...snapshot, answers: { q: '最新' } };
  post.mockResolvedValueOnce({ data: { revision: 'other', snapshot } })
    .mockResolvedValueOnce({ data: { revision: 'new', snapshot: cloud } })
    .mockResolvedValueOnce({ data: { submitted: true } });
  const s = open();
  await ready(s, 'choose');
  s.choose('local');
  notify('submitted', 'unrelated');
  expect(s.view().peerUpdated).toBeFalsy();
  notify('new');
  expect(s.view().peerUpdated).toBe(true);
  expect(await s.beforeSubmit()).toBeNull();
  await ready(s, 'conflict');
  expect(s.choose('remote')).toEqual(cloud);
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
  notify('submitted');
  await ready(s, 'submitted');
  expect(await s.beforeSubmit()).toBeNull();
  expect(post.mock.calls.every(([, body]) => (body as { op: string }).op === 'read')).toBe(true);
});

it('does not flush an edit after its local copy was replaced by a sibling', async () => {
  post.mockResolvedValueOnce(empty);
  const s = open();
  await ready(s);
  s.change(snapshot);
  const key = OUTBOX_PREFIX + scope;
  const sibling = JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), revision: 'other' });
  localStorage.setItem(key, sibling);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: sibling }));
  await s.flush();
  expect(s.view()).toMatchObject({ status: 'failed', peerUpdated: true });
  expect(await s.beforeSubmit()).toBeNull();
  expect(post).toHaveBeenCalledOnce();
  expect(localStorage.getItem(key)).toBe(sibling);
});

it('does not overwrite newer offline answers on a delayed 412 after submit', async () => {
  const key = OUTBOX_PREFIX + scope;
  const queued = JSON.stringify({ id: 'example', scope, revision: 'other', base: 'first',
    time: Date.now(), snapshot: { ...snapshot, answers: { q: '另一分頁' } } });
  post.mockResolvedValueOnce({ data: { revision: 'first', snapshot } })
    .mockResolvedValueOnce({ data: { revision: 'latest', snapshot } });
  const s = open();
  await ready(s, 'choose');
  s.choose('local');
  localStorage.setItem(key, queued);
  s.submitFailed({ response: { status: 412 } });
  await ready(s, 'conflict');
  expect(localStorage.getItem(key)).toBe(queued);
});

it('reports a local draft when connectivity drops during debounce, then flushes only on reconnect', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  post.mockResolvedValueOnce(empty).mockImplementationOnce(async (_, data) => ({ data } as never));
  const s = open();
  await ready(s);
  s.change(snapshot);
  online.mockReturnValue(false);
  window.dispatchEvent(new Event('offline'));
  expect(s.view().status).toBe('local');
  expect(await s.beforeSubmit()).toBeNull();
  online.mockReturnValue(true);
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(s.view().status).toBe('saved'));
  expect(post).toHaveBeenCalledTimes(2);
});

it.each([true, false])('retains the prior base when reopening without the cloud, edit=%s', async edit => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const key = OUTBOX_PREFIX + scope;
  const saved = { id: 'example', scope, revision: 'offline', base: 'earlier', time: Date.now(), snapshot };
  localStorage.setItem(key, JSON.stringify(saved));
  post.mockRejectedValueOnce(new Error('connection dropped')).mockImplementationOnce(async (_, data) => ({ data } as never));
  const s = open();
  await ready(s, 'choose');
  expect(s.choose('local')).toEqual(snapshot);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(saved);
  if (edit) s.change({ ...snapshot, answers: { q: '重新開啟後補充' } });
  online.mockReturnValue(true);
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(s.view().status).toBe('saved'));
  expect(s.view().phase).toBe('editing');
  expect(post.mock.calls[1][1]).toMatchObject({ base: 'earlier', snapshot: {
    answers: { q: edit ? '重新開啟後補充' : '離線編輯' },
  } });
  expect(localStorage.getItem(key)).toBeNull();
  expect(post).toHaveBeenCalledTimes(2);
});

it('checks a returning tab for another device and never replaces the editor on its own', async () => {
  const remote = { data: { snapshot, revision: 'phone' } };
  post.mockResolvedValueOnce(empty).mockResolvedValueOnce(remote).mockResolvedValueOnce(remote);
  const sync = open();
  await ready(sync);
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(() => expect(sync.view().peerUpdated).toBe(true));
  expect(sync.view().phase).toBe('editing');
  expect(await sync.beforeSubmit()).toBeNull();
  await ready(sync,'choose');
  expect(sync.choose('remote')).toEqual(snapshot);
  expect(post.mock.calls.every(([,request])=>(request as {op:string}).op==='read')).toBe(true);
});

it('resolves a lost submission acknowledgement when a clean tab reconnects', async () => {
  post.mockResolvedValueOnce(empty).mockResolvedValueOnce({data:{submitted:true}});
  const sync = open();
  await ready(sync);
  window.dispatchEvent(new Event('online'));
  await ready(sync,'submitted');
  expect(post).toHaveBeenCalledTimes(2);
});

it('keeps the last save time when comparing and never writes a draft just to inspect it', async () => {
  const updatedAt = '2026-10-02T15:51:01.000Z';
  const first = { data: { revision: 'old', snapshot, updatedAt } };
  const latest = { data: { revision: 'new', snapshot, updatedAt: '2026-10-02T15:51:30.000Z' } };
  post.mockResolvedValueOnce(first).mockResolvedValueOnce(first)
    .mockRejectedValueOnce(new Error('disconnected')).mockResolvedValueOnce(latest);
  const s = open();
  await ready(s, 'choose');
  s.choose('local');
  s.review();
  await ready(s);
  expect(s.view().status).toBe('saved');
  s.review();
  await vi.waitFor(() => expect(s.view().status).toBe('readingFailed'));
  s.retry();
  await ready(s, 'conflict');
  expect(s.view().comparison?.localTime).toBe(Date.parse(updatedAt));
  expect(s.view().updatedAt).toBe(latest.data.updatedAt);
  expect(post.mock.calls.map(([,body]) => (body as {op:string}).op)).toEqual(['read','read','read','read']);
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
});

it('換帳號後，即使舊分頁還沒收到 storage 事件也不能寫回或送出草稿', async () => {
  localStorage.setItem(SESSION_OWNER, 'first');
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  post.mockResolvedValueOnce(empty);
  const s = open();
  await ready(s);
  s.change(snapshot);
  localStorage.setItem(SESSION_OWNER, 'second');
  clearEditorDrafts();
  s.change(snapshot);
  await s.flush();
  window.dispatchEvent(new Event('pagehide'));
  expect(await s.beforeSubmit()).toBeNull();
  expect(s.choose('local')).toBeNull();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(OUTBOX_PREFIX + scope)).toBeNull();
});

it('keeps the optional pause hint separate from the saved answer payload', async () => {
  post.mockResolvedValueOnce(empty).mockImplementationOnce(async (_,data)=>({data} as never));
  const s=new FillSync('example',scope);
  stop.push(s.start());
  await ready(s);
  const pendingItem='90000000-0000-4444-8888-000000000000';
  s.change({...snapshot,pendingItem});
  await s.flush();
  expect(post.mock.calls[1][1]).toMatchObject({pendingItem, snapshot});
  expect((post.mock.calls[1][1] as {snapshot:object}).snapshot).not.toHaveProperty('pendingItem');
});

it('does not send pause hints for public guests',async()=>{
  post.mockResolvedValueOnce(empty).mockImplementationOnce(async (_,data)=>({data} as never));
  const s=open();
  await ready(s);
  s.change({...snapshot,pendingItem:'90000000-0000-4444-8888-000000000000'});
  await s.flush();
  expect(post.mock.calls[1][1]).not.toHaveProperty('pendingItem');
  expect((post.mock.calls[1][1] as {snapshot:object}).snapshot).toEqual(snapshot);
});
