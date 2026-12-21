import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { check } from './check-preview-ai.mjs';

const api = createRequire(new URL('../apps/api/package.json', import.meta.url));
api('@nestjs/common').Logger.overrideLogger(false);
const account = 'f'.repeat(32);
const original = process.env;
let requests;
let reply;

beforeEach((t) => {
  // Deliberately discard any inherited keys, cache settings and URLs.
  process.env = {
    NODE_ENV: 'test',
    QUANWEN_PREVIEW: '1',
    ZAI_API_KEY: 'fake-glm',
    DEEPSEEK_API_KEY: 'fake-paid',
    CLOUDFLARE_AI_API_TOKEN: 'fake-workers',
    CLOUDFLARE_ACCOUNT_ID: account,
    CLOUDFLARE_AI_FREE_PLAN: '1',
    OPENROUTER_API_KEY: 'fake-router',
    NVIDIA_INTERNAL_EVAL: '1',
    NVIDIA_API_KEY: 'fake-nvidia',
  };
  requests = [];
  reply = undefined;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });
    if (!reply) throw new Error('unexpected request');
    return reply;
  });
});

afterEach(() => {
  process.env = original;
});

function response(results, model) {
  return Response.json({
    model,
    choices: [
      {
        message: { content: JSON.stringify({ results }) },
        finish_reason: 'stop',
      },
    ],
  });
}

test('configuration is offline and redacts the complete environment', async () => {
  const status = await check([]);
  assert.equal(status.mode, 'configuration-only');
  assert.equal(status.providers.find((p) => p.provider === 'DeepSeek').configured, false);
  assert.equal(status.providers.find((p) => p.provider === 'NVIDIA').mode, 'evaluation');
  assert.doesNotMatch(JSON.stringify(status), /fake-|f{32}|Bearer/);
  assert.equal(requests.length, 0);
});

test('rejects non-preview contexts, custom inputs, missing credentials and paid providers before fetch', async () => {
  const baseline = { ...process.env };
  for (const [args, values] of [
    [['--live', 'openrouter'], { QUANWEN_PREVIEW: '0' }],
    [['--live', 'openrouter'], { NODE_ENV: 'production' }],
    [['--live', 'openrouter'], { RENDER_SERVICE_ID: 'preview' }],
    [['--live', 'openrouter'], { OPENROUTER_API_KEY: ' ' }],
    [['--live', 'nvidia'], { NVIDIA_INTERNAL_EVAL: '0' }],
    [['--live', 'nvidia', 'question'], {}],
    [['--live', 'cloudflare'], { CLOUDFLARE_AI_FREE_PLAN: '0' }],
    [['--live', 'cloudflare'], { CLOUDFLARE_ACCOUNT_ID: 'invalid' }],
    [['--live', 'deepseek'], {}],
    [['--live', 'https://example.org'], {}],
  ]) {
    process.env = { ...baseline, ...values };
    assert.equal((await check(args)).ok, false);
  }
  assert.equal(requests.length, 0);
});

for (const [name, host, token, model] of [
  ['cloudflare', 'api.cloudflare.com', 'fake-workers', '@cf/qwen/qwen3.8-27b'],
  ['openrouter', 'openrouter.ai', 'fake-router', 'z-ai/glm-5.3:free'],
  ['nvidia', 'integrate.api.nvidia.com', 'fake-nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
]) {
  test(name + ' checks a complete, shuffled, synthetic batch in one isolated call', async () => {
    // Frozen batch 0 has ten valid and ten invalid rows. Row 1 is valid and row 3 is invalid.
    const results = Array.from({ length: 20 }, (_, i) => [
      i + 1,
      i === 0 ? 'R' : i === 2 ? 'M' : 'A',
      90,
    ]).reverse();
    reply = response(results, model);
    const result = await check(['--live', name]);
    assert.deepEqual(
      [
        result.ok,
        result.samples,
        result.decided,
        result.correct,
        result.manual,
        result.falsePass,
        result.falseReject,
      ],
      [true, 20, 19, 9, 1, 9, 1],
    );
    assert.equal(requests.length, 1);
    const { url, init } = requests[0];
    assert.equal(new URL(url).origin, 'https://' + host);
    assert.equal(init.headers.Authorization, 'Bearer ' + token);
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    assert.equal(body.model, model);
    assert.equal(body.messages[1].content.split('\n').length, 21);
    assert.doesNotMatch(init.body, /fake-|label|valid|reviewer|f{32}/);
    if (name === 'openrouter') {
      assert.deepEqual(body.provider.max_price, { prompt: 0, completion: 0 });
      assert.equal(body.provider.data_collection, 'deny');
      assert.ok(body.provider.ignore.includes('Nvidia'));
    }
    assert.equal(process.env.ZAI_CACHE_DISABLED, undefined);
  });
}

test('a provider failure cannot retry, switch, expose a response or report a score', async () => {
  reply = new Response('fake-sensitive-error', { status: 429 });
  const result = await check(['--live', 'openrouter']);
  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.doesNotMatch(JSON.stringify(result), /fake-|correct|manual/);
  assert.equal(requests.length, 1);
});

test('invalid and incomplete predictions never count as a successful probe', async () => {
  for (const rows of [[], [[1, 'R', 90]], Array(20).fill([1, 'A', 98])]) {
    reply = response(rows);
    const result = await check(['--live', 'nvidia']);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'invalid-batch');
    assert.equal(result.correct, undefined);
  }
  assert.equal(requests.length, 3);
});
