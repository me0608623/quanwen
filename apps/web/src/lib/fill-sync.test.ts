import { afterEach, expect, it, vi } from 'vitest';
import { api } from './api';
import { OUTBOX_PREFIX } from './draft-storage';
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
