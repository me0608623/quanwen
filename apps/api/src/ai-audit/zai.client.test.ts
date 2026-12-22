/**
 * Phase II.1: ZaiClient 加固後行為驗證
 *
 * 用 vi.spyOn(global, 'fetch') mock。每個 case 獨立 reset。
 * timeout / retry 用 fake timers 避免真等。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withModelFallback } from '../ai/model-fallback';
import { zaiTelemetry } from './telemetry';
import { ZaiClient, ZaiError } from './zai.client';

const KEY = 'test-zai-key';

describe('ZaiClient', () => {
  let client: ZaiClient;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.ZAI_API_KEY = KEY;
    process.env.ZAI_BASE_URL = 'https://api.test.local/v4';
    process.env.ZAI_MODEL = 'test-glm';
    process.env.ZAI_TIMEOUT_MS = '500';
    process.env.ZAI_MAX_RETRIES = '2';
    client = new ZaiClient();
    // 重要：cast 到 any 因為 fetch 的 spy 型別 narrow 在 TS strict 下複雜
     
    fetchSpy = vi.spyOn(global, 'fetch') as any;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockOk(content: string, usage = { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }) {
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          id: 'resp-1',
          choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage,
        }),
    } as Response);
  }

  function mockHttp(status: number, errorBody = 'oops') {
    return Promise.resolve({
      ok: false,
      status,
      text: () => Promise.resolve(errorBody),
    } as Response);
  }

  it.each([
    ['glm-4.6', 'glm-4.7-flash'],
    ['glm-4.5-flash', 'glm-4.5-flash'],
  ])('restricts preview requests to free models (%s)', async (model, expected) => {
    vi.stubEnv('QUANWEN_PREVIEW', '1');
    try {
      fetchSpy.mockReturnValueOnce(mockOk('ok'));
      await client.chat([{ role: 'user', content: 'preview' }], { model });
      expect(JSON.parse(fetchSpy.mock.calls[0][1].body).model).toBe(expected);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('records the requested preview model for fresh, cached and failed calls', async () => {
    vi.stubEnv('QUANWEN_PREVIEW', '1');
    try {
      const records = vi.spyOn(zaiTelemetry, 'record');
      fetchSpy.mockReturnValueOnce(mockOk('ok')).mockReturnValueOnce(mockHttp(401));
      const messages = [{ role: 'user' as const, content: 'preview model log' }];
      await client.chat(messages);
      await client.chat(messages);
      await expect(client.chat(messages, { cache: false })).rejects.toMatchObject({ status: 401 });
      expect(records.mock.calls.map(([r]) => [r.finishReason, r.model])).toEqual([
        ['stop', 'glm-4.7-flash'],
        ['cache_hit', 'glm-4.7-flash'],
        ['error', 'glm-4.7-flash'],
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('masks the outgoing request, decoded provider output, cache and parse errors', async () => {
    const contact = 'tester@example.test';
    fetchSpy.mockReturnValueOnce(mockOk('{"summary":"tester\\u0040example.test"}'));
    for (let i = 0; i < 2; i++) {
      const result = await client.jsonChat('sys', '您好 ' + contact);
      expect(result).toEqual({ summary: '[已遮蔽]' });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][1].body).not.toContain(contact);
    expect(fetchSpy.mock.calls[0][1].body).toContain('您好 [已遮蔽]');
    const log = vi.spyOn(client['logger'], 'error').mockImplementation(() => {});
    try {
      fetchSpy.mockReturnValueOnce(mockOk('{"summary": secretMarker ' + contact + '}'));
      await expect(client.jsonChat('sys', 'invalid')).rejects.toMatchObject({ kind: 'parse', message: 'AI 回應無法解析為 JSON' });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/secretMarker|tester/);
    } finally {
      log.mockRestore();
    }
  });

  it('returns arrays without silently dropping the outer list', async () => {
    fetchSpy.mockReturnValueOnce(mockOk('[{"idx":1,"sentiment":"positive"},{"idx":2,"sentiment":"negative"}]'));
    expect(await client.jsonChat('sys', 'sentiments')).toHaveLength(2);
  });

  it('1. happy path：合法 JSON 回應一次成功', async () => {
    fetchSpy.mockReturnValueOnce(mockOk('{"k":"v"}'));
    const result = await client.jsonChat<{ k: string }>('sys', 'usr');
    expect(result).toEqual({ k: 'v' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('2. 5xx 後成功：retry 第二次拿到 200', async () => {
    fetchSpy
      .mockReturnValueOnce(mockHttp(503, 'server busy'))
      .mockReturnValueOnce(mockOk('{"ok":true}'));

    const result = await client.jsonChat<{ ok: boolean }>('sys', 'usr');
    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  }, 10_000);

  it('3. 連續 5xx 直到 maxRetries+1 → throw ZaiError(http_5xx)', async () => {
    fetchSpy.mockReturnValue(mockHttp(502, 'bad gateway'));

    try {
      await client.chat([{ role: 'user', content: 'hi' }]);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ZaiError);
      const z = err as ZaiError;
      expect(z.kind).toBe('http_5xx');
      expect(z.status).toBe(502);
      expect(z.attempts).toBe(3); // maxRetries=2 → 1+2 = 3
      expect(z.retryable).toBe(true);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  }, 10_000);

  it('switches after a single 429, observes Retry-After and resumes the preferred model', async () => {
    vi.useFakeTimers();
    try {
      fetchSpy.mockResolvedValueOnce(new Response('{"error":{"code":"1305"}}', {
        status: 429, headers: { 'Retry-After': '60' },
      })).mockReturnValue(mockOk('{"ok":true}'));
      const run = () => withModelFallback(client, 'glm-4.7-flash', options =>
        client.jsonChat('system', 'user', { ...options, cache: false }));
      expect(await run()).toEqual({ value: { ok: true }, requestedModel: 'glm-4.7-flash', model: 'glm-4.5-flash' });
      await vi.advanceTimersByTimeAsync(50_000);
      await run();
      await vi.advanceTimersByTimeAsync(11_000);
      expect((await run()).model).toBe('glm-4.7-flash');
      expect(fetchSpy.mock.calls.map((c: [unknown, RequestInit]) => JSON.parse(String(c[1].body)).model)).toEqual([
        'glm-4.7-flash', 'glm-4.5-flash', 'glm-4.5-flash', 'glm-4.7-flash',
      ]);
    } finally { vi.useRealTimers(); }
  });

  it('recovers from a busy backup when a new request started in cooldown', async () => {
    vi.useFakeTimers();
    try {
      const busy = () => new ZaiError('http_4xx', 'overload', 1, 429, '1305');
      const run = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce('first')
        .mockRejectedValueOnce(busy()).mockResolvedValueOnce('next');
      await withModelFallback(client, 'glm-4.7-flash', run);
      const next = withModelFallback(client, 'glm-4.7-flash', run);
      await vi.advanceTimersByTimeAsync(44_999);
      expect(run).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(await next).toEqual({ model: 'glm-4.7-flash', value: 'next' });
      expect(run.mock.calls.map(([o]) => o.model)).toEqual([
        'glm-4.7-flash', 'glm-4.5-flash', 'glm-4.5-flash', 'glm-4.7-flash',
      ]);
      expect(run.mock.calls[2][0].totalTimeoutMs).toBe(75_000);
      expect(run.mock.calls[3][0]).toMatchObject({ maxRetries: 0, totalTimeoutMs: 30_000 });
    } finally { vi.useRealTimers(); }
  });

  it('returns a malformed backup result to the caller without waiting out the cooldown', async () => {
    vi.useFakeTimers();
    try {
      const invalid = new ZaiError('parse', 'invalid format', 1);
      const run = vi.fn().mockRejectedValueOnce(new ZaiError('timeout', 'slow', 1))
        .mockResolvedValueOnce('first').mockRejectedValueOnce(invalid);
      await withModelFallback(client, 'glm-4.7-flash', run);
      const result = withModelFallback(client, 'glm-4.7-flash', run).catch(error => error);
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(await result).toBe(invalid);
      expect(run.mock.calls.map(([o]) => o.model)).toEqual(['glm-4.7-flash', 'glm-4.5-flash', 'glm-4.5-flash']);
    } finally { vi.useRealTimers(); }
  });

  it('keeps the final attempt inside the deadline after a backup timeout', async () => {
    vi.useFakeTimers();
    try {
      const timeout = new ZaiError('timeout', 'slow', 1);
      const run = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce('first')
        .mockImplementationOnce(async () => { vi.setSystemTime(Date.now() + 75_030); throw timeout; })
        .mockResolvedValueOnce('recovered');
      await withModelFallback(client, 'glm-4.7-flash', run);
      expect(await withModelFallback(client, 'glm-4.7-flash', run)).toMatchObject({ value: 'recovered' });
      expect(run.mock.calls[3][0]).toMatchObject({ totalTimeoutMs: 29_970, maxRetries: 0 });
    } finally { vi.useRealTimers(); }
  });

  it('does not bounce back in the same operation or wait past a long provider hold', async () => {
    const busy = new ZaiError('http_4xx', 'busy', 1, 429, '1305', 180_000);
    const run = vi.fn().mockRejectedValue(busy);
    await expect(withModelFallback(client, 'glm-4.7-flash', run)).rejects.toBe(busy);
    await expect(withModelFallback(client, 'glm-4.7-flash', run)).rejects.toBe(busy);
    expect(run.mock.calls.map(([o]) => o.model)).toEqual(['glm-4.7-flash', 'glm-4.5-flash', 'glm-4.5-flash']);
  });

  it('aborts a slow primary and uses only the remaining deadline for the second model', async () => {
    vi.useFakeTimers();
    try {
      fetchSpy.mockImplementationOnce((_: unknown, init?: RequestInit) => new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')))))
        .mockReturnValueOnce(mockOk('backup'));
      const calls: number[] = [];
      const pending = withModelFallback(client, 'glm-4.7-flash', options => {
        calls.push(options.totalTimeoutMs!);
        return client.chat([{ role: 'user', content: 'hello' }], options);
      }, 800);
      await vi.advanceTimersByTimeAsync(400);
      expect(await pending).toMatchObject({ value: 'backup', model: 'glm-4.5-flash' });
      expect(calls).toEqual([400, 400]);
    } finally { vi.useRealTimers(); }
  });

  it.each([['glm-4.5-flash', 503], ['platform', 429], ['glm-4.7-flash', 401], ['glm-4.7-flash', 400]] as const)(
    'does not switch recursively or on configuration errors (%s, %i)', async (model, status) => {
      const run = vi.fn().mockRejectedValue(new ZaiError('http_4xx', 'failed', 1, status));
      await expect(withModelFallback(client, model, run)).rejects.toThrow('failed');
      expect(run).toHaveBeenCalledTimes(1);
    });

  it.each(['1305', 1305])('retries transient overload code %s', async code => {
    fetchSpy
      .mockReturnValueOnce(mockHttp(429, JSON.stringify({ error: { code } })))
      .mockReturnValueOnce(mockOk('{"ok":true}'));
    await expect(client.jsonChat('sys', 'usr')).resolves.toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it.each(['{"error":{"code":"1113"}}', '{"error":{"code":1308}}', 'busy'])(
    'does not retry quota or unrecognized 429 responses (%s)', async body => {
      fetchSpy.mockReturnValue(mockHttp(429, body));
      await expect(client.chat([{ role: 'user', content: 'hi' }])).rejects.toMatchObject({
        status: 429, retryable: false, attempts: 1,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    },
  );

  it('4. 4xx 不 retry → 立即 throw ZaiError(http_4xx)', async () => {
    fetchSpy.mockReturnValueOnce(mockHttp(400, 'bad request'));

    try {
      await client.chat([{ role: 'user', content: 'hi' }]);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ZaiError);
      const z = err as ZaiError;
      expect(z.kind).toBe('http_4xx');
      expect(z.attempts).toBe(1);
      expect(z.retryable).toBe(false);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('5. 401/403 → kind=http_401', async () => {
    fetchSpy.mockReturnValueOnce(mockHttp(401, 'unauthorized'));

    try {
      await client.chat([{ role: 'user', content: 'hi' }]);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ZaiError);
      expect((err as ZaiError).kind).toBe('http_401');
    }
  });

  it('6. ZAI_API_KEY 未設定 → kind=http_401 立即 throw', async () => {
    delete process.env.ZAI_API_KEY;
    const c = new ZaiClient();

    try {
      await c.chat([{ role: 'user', content: 'hi' }]);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ZaiError);
      expect((err as ZaiError).kind).toBe('http_401');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('7. JSON parse 失敗 → kind=parse', async () => {
    fetchSpy.mockReturnValueOnce(mockOk('這不是 JSON 是純中文'));

    try {
      await client.jsonChat('sys', 'usr');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ZaiError);
      expect((err as ZaiError).kind).toBe('parse');
    }
  });

  it('8. JSON 在 markdown code fence 內 → 仍可解析', async () => {
    fetchSpy.mockReturnValueOnce(mockOk('```json\n{"wrapped": true}\n```'));
    const result = await client.jsonChat<{ wrapped: boolean }>('sys', 'usr');
    expect(result).toEqual({ wrapped: true });
  });

  it('9. timeout → AbortError → kind=timeout 且 retry', async () => {
    process.env.ZAI_TIMEOUT_MS = '50';
    process.env.ZAI_MAX_RETRIES = '1';
    const c = new ZaiClient();

    // 第一次 fetch 模擬永遠 hang（AbortController 會在 50ms 後 abort）
    let firstResolveAbort: ((reason?: unknown) => void) | undefined;
    fetchSpy.mockReturnValueOnce(
      new Promise((_, reject) => {
        firstResolveAbort = reject;
      }) as Promise<Response>,
    );
    fetchSpy.mockReturnValueOnce(mockOk('{"ok":true}'));

    // 注：實際 AbortController abort 時 fetch 會 throw AbortError，
    // 我們的 mock 簡化：手動 schedule reject
    setTimeout(() => firstResolveAbort?.(Object.assign(new Error('aborted'), { name: 'AbortError' })), 60);

    const result = await c.jsonChat<{ ok: boolean }>('sys', 'usr');
    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  }, 15_000);

  it('bounds retries and body reads by the same overall deadline', async () => {
    vi.useFakeTimers();
    try {
      fetchSpy.mockReturnValueOnce(mockHttp(503)).mockImplementationOnce(async (_url: unknown, init?: RequestInit) => ({
        ok: true,
        json: () => new Promise((_, reject) => init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
      } as Response));
      const result = expect(client.jsonChat('sys', 'usr', { totalTimeoutMs: 700 }))
        .rejects.toMatchObject({ kind: 'timeout', attempts: 2 });
      await vi.advanceTimersByTimeAsync(700);
      await result;
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('honors Retry-After and gives a second overload more recovery time', async () => {
    vi.useFakeTimers();
    try {
      const body = JSON.stringify({ error: { code: '1305' } });
      fetchSpy.mockResolvedValueOnce(new Response(body, { status: 429, headers: { 'Retry-After': '5' } }))
        .mockReturnValueOnce(mockHttp(429, body)).mockReturnValueOnce(mockOk('{"ok":true}'));
      const result = client.jsonChat('sys', 'usr');
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(12000);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toEqual({ ok: true });
      expect(fetchSpy).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry overload if the wait would outlast the caller', async () => {
    fetchSpy.mockReturnValue(mockHttp(429, JSON.stringify({ error: { code: '1305' } })));
    await expect(client.jsonChat('sys', 'usr', { totalTimeoutMs: 2000 }))
      .rejects.toMatchObject({ status: 429, attempts: 1 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('10. ZaiError.retryable 對各 kind 判斷正確', () => {
    expect(new ZaiError('timeout', '', 1).retryable).toBe(true);
    expect(new ZaiError('network', '', 1).retryable).toBe(true);
    expect(new ZaiError('http_5xx', '', 1).retryable).toBe(true);
    expect(new ZaiError('http_4xx', '', 1).retryable).toBe(false);
    expect(new ZaiError('http_401', '', 1).retryable).toBe(false);
    expect(new ZaiError('parse', '', 1).retryable).toBe(false);
  });

  describe('Phase II.3 — response cache', () => {
    it('11. 同 prompt 第二次呼叫 → CACHE_HIT，fetch 不被叫第二次', async () => {
      fetchSpy.mockReturnValueOnce(mockOk('{"k":"v"}'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'same prompt' }];
      const a = await client.chat(messages);
      const b = await client.chat(messages);

      expect(a).toBe(b);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('12. options.cache=false 旁路 cache → 第二次仍 fetch', async () => {
      fetchSpy
        .mockReturnValueOnce(mockOk('{"x":1}'))
        .mockReturnValueOnce(mockOk('{"x":2}'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'bypass' }];
      await client.chat(messages, { cache: false });
      await client.chat(messages, { cache: false });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('13. 不同 temperature → 不同 cache key', async () => {
      fetchSpy
        .mockReturnValueOnce(mockOk('first'))
        .mockReturnValueOnce(mockOk('second'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'temp-sensitive' }];
      const a = await client.chat(messages, { temperature: 0.3 });
      const b = await client.chat(messages, { temperature: 0.5 });

      expect(a).toBe('first');
      expect(b).toBe('second');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('14. ZAI_CACHE_DISABLED=true → cache 失效', async () => {
      process.env.ZAI_CACHE_DISABLED = 'true';
      const c = new ZaiClient();
      fetchSpy
        .mockReturnValueOnce(mockOk('one'))
        .mockReturnValueOnce(mockOk('two'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'no cache' }];
      const a = await c.chat(messages);
      const b = await c.chat(messages);

      expect(a).toBe('one');
      expect(b).toBe('two');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      delete process.env.ZAI_CACHE_DISABLED;
    });

    it('15. clearCache() 後再呼叫 → 重新 fetch', async () => {
      fetchSpy
        .mockReturnValueOnce(mockOk('a'))
        .mockReturnValueOnce(mockOk('b'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'clear test' }];
      await client.chat(messages);
      client.clearCache();
      const second = await client.chat(messages);

      expect(second).toBe('b');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('16. truncated 結果（finish_reason=length）不寫 cache', async () => {
      fetchSpy
        .mockReturnValueOnce(
          Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                id: 'r',
                choices: [{ message: { content: 'truncated' }, finish_reason: 'length' }],
                usage: { prompt_tokens: 5, completion_tokens: 10, total_tokens: 15 },
              }),
          } as Response),
        )
        .mockReturnValueOnce(mockOk('full'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'truncated case' }];
      await client.chat(messages);
      const second = await client.chat(messages);

      expect(second).toBe('full');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('17. cache TTL 過期 → 重新 fetch', async () => {
      process.env.ZAI_CACHE_TTL_MS = '50';
      const c = new ZaiClient();
      fetchSpy
        .mockReturnValueOnce(mockOk('initial'))
        .mockReturnValueOnce(mockOk('refreshed'));

      const messages: { role: 'user'; content: string }[] = [{ role: 'user', content: 'ttl test' }];
      const a = await c.chat(messages);
      expect(a).toBe('initial');

      await new Promise((r) => setTimeout(r, 80));

      const b = await c.chat(messages);
      expect(b).toBe('refreshed');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    }, 5000);
  });
});
