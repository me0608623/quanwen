// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('ensureClosedReady cold connection', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubEnv('NEXT_PUBLIC_CLOSED_BETA', '1');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('joins two callers into one anonymous relay request that resolves 204', async () => {
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const signal = init?.signal ?? null;
          const timer = setTimeout(() => {
            resolve(new Response(null, { status: 204 }));
          }, 48000);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('aborted'));
            },
            { once: true },
          );
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { ensureClosedReady } = await import('./closed-ready');

    const first: Promise<boolean> = ensureClosedReady();
    const second: Promise<boolean> = ensureClosedReady();

    await vi.advanceTimersByTimeAsync(48001);

    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0] as [
      RequestInfo | URL,
      RequestInit,
    ];
    expect(String(input)).toContain('/api/v1/beta/connection');
    expect(init).toMatchObject({ credentials: 'omit' });
  });
});
