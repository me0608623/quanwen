import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ZaiError, ZaiClient } from '../ai-audit/zai.client';
import { CF, OR, NV, COMPARISON, providerStatus } from './provider-catalog';
import { routeFree, modelHealth } from './model-fallback';
import { SurveyModelSchema } from './survey-models';
import { AiInsightsService } from '../surveys/ai-insights.service';

const primary = 'glm-4.7-flash';
const secondary = 'glm-4.5-flash';
const network = vi.fn();
const reply = (model?: string) =>
  new Response(
    JSON.stringify({
      model,
      choices: [{ message: { content: '{"value":"OK"}' }, finish_reason: 'stop' }],
    }),
    { status: 200 },
  );
beforeEach(() => {
  for (const [name, value] of Object.entries({
    ZAI_API_KEY: 'test-zai',
    OPENROUTER_API_KEY: 'test-router',
    NVIDIA_API_KEY: 'test-nvidia',
    NVIDIA_INTERNAL_EVAL: '1',
    QUANWEN_PREVIEW: '1',
    CLOUDFLARE_ACCOUNT_ID: 'b'.repeat(32),
    CLOUDFLARE_AI_API_TOKEN: 'test-workers',
    CLOUDFLARE_AI_FREE_PLAN: '1',
    DEEPSEEK_API_KEY: 'unused-paid',
  }))
    vi.stubEnv(name, value);
  vi.stubGlobal('fetch', network.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('isolates credentials, masks prompts and pins a free model after independent failures', async () => {
  const client = new ZaiClient();
  const limited = () => new Response('', { status: 429, headers: { 'retry-after': '60' } });
  network
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(reply('z-ai/glm-5.3:free'));
  const result = await routeFree(client, primary, 'check', (opt) =>
    client.jsonChat('system', 'me@test.example 0912-333-456', { ...opt, promptKey: 'attention-check' }),
  );
  expect(result).toEqual({ model: OR, requestedModel: primary, value: { value: 'OK' } });
  const calls = network.mock.calls.map(([url, init]) => [
    new URL(url).host,
    init.headers.Authorization,
    JSON.parse(init.body).model,
  ]);
  expect(calls).toEqual([
    ['api.z.ai', 'Bearer test-zai', primary],
    ['api.cloudflare.com', 'Bearer test-workers', '@cf/qwen/qwen3.8-27b'],
    ['api.z.ai', 'Bearer test-zai', secondary],
    ['openrouter.ai', 'Bearer test-router', 'z-ai/glm-5.3:free'],
  ]);
  expect(JSON.stringify(network.mock.calls)).not.toMatch(/0912|me@test|unused-paid|test-nvidia/);
  expect(JSON.parse(network.mock.calls[3][1].body).provider).toMatchObject({
    data_collection: 'deny',
    max_price: { prompt: 0, completion: 0 },
  });
  const invoke = vi.fn().mockResolvedValue('ok');
  await routeFree(client, primary, 'check', invoke);
  expect(invoke.mock.calls[0][0].model).toBe(CF);
});

it('keeps customer inputs away from evaluation and paid providers even when configured', async () => {
  const client = new ZaiClient();
  for (const model of [NV, 'deepseek-flash', CF, OR]) {
    expect(SurveyModelSchema.safeParse(model).success).toBe(false);
    await expect(
      client.jsonChat('s', 'real', { model, promptKey: 'quality_audit.holistic_judge' }),
    ).rejects.toThrow();
  }
  expect(network).not.toHaveBeenCalled();
  network.mockResolvedValueOnce(reply());
  await client.jsonChat('s', 'synthetic', { model: NV, promptKey: COMPARISON });
  expect(network.mock.calls[0][0]).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
  vi.stubEnv('QUANWEN_PREVIEW', '0');
  vi.stubEnv('CLOUDFLARE_AI_FREE_PLAN', '0');
  for (const model of [NV, CF])
    await expect(client.jsonChat('s', 'p', { model, promptKey: COMPARISON })).rejects.toThrow();
  expect(network).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(providerStatus())).not.toContain('test-');
});

it('reserves time for each provider and never waits in a rate-limit loop', async () => {
  vi.useFakeTimers();
  const start = Date.now();
  const budgets: number[] = [];
  await expect(
    routeFree(new ZaiClient(), primary, 'check', async (opt) => {
      const ms = opt.totalTimeoutMs!;
      budgets.push(ms);
      vi.setSystemTime(Date.now() + ms);
      throw new ZaiError('timeout', 'slow', 1);
    }),
  ).rejects.toThrow('slow');
  expect(budgets).toHaveLength(4);
  expect(Math.max(...budgets)).toBeLessThanOrEqual(8000);
  expect(Date.now() - start).toBeLessThanOrEqual(19000);
});

it('can use Workers without a Z.ai key and never shares answer samples with it', async () => {
  vi.stubEnv('ZAI_API_KEY', '');
  const client = new ZaiClient();
  network.mockResolvedValueOnce(
    new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"彙總報告"}' } }] })),
  );
  const result = await new AiInsightsService(client).analyze({
    title: '彙總測試',
    totalResponses: 12,
    questionStats: [
      { questionId: 'a', title: '意見', type: 'text', totalAnswers: 12, sampleTexts: ['private answer'] },
    ],
  });
  expect(result).toMatchObject({ model: CF, requestedModel: primary, summary: '彙總報告' });
  expect(network).toHaveBeenCalledTimes(1);
  expect(network.mock.calls[0][1].body).not.toContain('private answer');
});

it('isolates repeated gateway failures and restores a recovered model without retaining content', async () => {
  vi.useFakeTimers();
  const client = new ZaiClient();
  const call = vi.fn(async ({model}: {model: string}) => {
    if (model === primary) throw new ZaiError('http_5xx', 'private', 1, 503);
    return 'ok';
  });
  for (let i=0; i<3; i++) expect((await routeFree(client, primary, 'analysis', call)).model).toBe(CF);
  expect(modelHealth(client, primary)).toEqual({ coolingSeconds:60, recentFailures:3 });
  expect(modelHealth(client, CF).coolingSeconds).toBe(0);
  expect((await routeFree(client, primary, 'check', call)).model).toBe(CF);
  expect(call.mock.calls.filter(([o]) => o.model === primary)).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(60000);
  expect((await routeFree(client, primary, 'author', async () => 'ok')).model).toBe(primary);
  expect(modelHealth(client, primary)).toEqual({ coolingSeconds:0, recentFailures:0 });
});

it('ranks by per-task latency and real in-flight load, releases slots and recovers after a minute', async () => {
  vi.useFakeTimers();
  const c = new ZaiClient();
  for (let i = 0; i < 3; i++)
    await routeFree(c, primary, 'analysis', async () => {
      vi.setSystemTime(Date.now() + 13500);
      return 1;
    });
  expect((await routeFree(c, primary, 'analysis', async () => 1)).model).toBe(CF);
  expect((await routeFree(c, primary, 'author', async () => 1)).model).toBe(primary);
  vi.setSystemTime(Date.now() + 61000);
  let release!: () => void;
  const latch = new Promise<void>((done) => {
    release = done;
  });
  const tasks = [1, 2].map(() => routeFree(c, primary, 'analysis', async () => latch));
  expect((await routeFree(c, primary, 'analysis', async () => 1)).model).toBe(CF);
  release();
  await Promise.all(tasks);
  expect((await routeFree(c, primary, 'analysis', async () => 1)).model).toBe(primary);
});
it('reranks error-prone providers without forwarding individual verdicts', async () => {
  const c = new ZaiClient();
  for (let i = 0; i < 3; i++)
    await routeFree(c, primary, 'analysis', async ({ model }) => {
      if (model === primary && i === 1) throw new ZaiError('http_5xx', 'mock', 1, 503);
      return true;
    });
  expect((await routeFree(c, primary, 'analysis', async () => true)).model).toBe(CF);
});

it('respects both GLM cooldowns when no other free provider is configured', async () => {
  vi.stubEnv('CLOUDFLARE_AI_API_TOKEN', '');
  vi.stubEnv('OPENROUTER_API_KEY', '');
  const c = new ZaiClient();
  const attempt = vi.fn(async () => {
    throw new ZaiError('timeout', 'timeout', 1);
  });
  await expect(routeFree(c, primary, 'analysis', attempt)).rejects.toThrow();
  await expect(routeFree(c, primary, 'analysis', attempt)).rejects.toThrow();
  expect(attempt).toHaveBeenCalledTimes(2);
  expect(modelHealth(c, secondary).coolingSeconds).toBeGreaterThan(0);
});
