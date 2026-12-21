import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_API_URL', '/api/v1');
  vi.stubEnv('NEXT_PUBLIC_OAUTH_PREVIEW', '1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it('shares a cold wake across reads and remembers only readiness for five minutes', async () => {
  const send = vi.fn().mockResolvedValueOnce(new Response('waking', { status: 503 }))
    .mockResolvedValueOnce(Response.json({ commit: 'a', webCommit: 'a' }))
    .mockResolvedValueOnce(Response.json({ commit: 'b', webCommit: 'a' }));
  vi.stubGlobal('fetch', send);
  const { ensurePreview, getReadiness } = await import('./preview-ready');
  const first = ensurePreview();
  expect(ensurePreview()).toBe(first);
  await vi.advanceTimersByTimeAsync(1001);
  expect(await first).toBe(true);
  expect(getReadiness()).toBe('ready');
  await ensurePreview();
  expect(send).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(300001);
  await ensurePreview();
  expect(getReadiness()).toBe('different');
});
it('avoids repeated probes after failure, allows explicit retry and stays off outside preview', async () => {
  const send = vi.fn().mockResolvedValueOnce(new Response('no', { status: 403 }))
    .mockResolvedValueOnce(Response.json({ commit: 'a', webCommit: 'a' }));
  vi.stubGlobal('fetch', send);
  const { ensurePreview } = await import('./preview-ready');
  expect(await ensurePreview()).toBe(false);
  expect(await ensurePreview()).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  expect(await ensurePreview(true)).toBe(true);
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:3001/api/v1');
  await ensurePreview(true);
  expect(send).toHaveBeenCalledTimes(2);
});
