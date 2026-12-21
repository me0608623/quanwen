// Run after pnpm --filter api build. Import only the compiled transport and synthetic data.
// No Nest application, DB, Redis, account identifiers or prompts in the output.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = createRequire(new URL('../apps/api/package.json', import.meta.url));
const usage = '用法為 node scripts/check-preview-ai.mjs [--live cloudflare|openrouter|nvidia]。';

export async function check(args) {
  const { providerStatus, CF, OR, NV, COMPARISON } = api('./dist/ai/provider-catalog.js');
  if (!args.length) {
    return {
      mode: 'configuration-only',
      providers: providerStatus().map(({ provider, model, ready, mode }) => ({
        provider,
        model,
        configured: ready,
        mode,
      })),
    };
  }
  const model = new Map([
    ['cloudflare', CF],
    ['openrouter', OR],
    ['nvidia', NV],
  ]).get(args[1]);
  if (args.length !== 2 || args[0] !== '--live' || !model) return { ok: false, error: usage };
  const env = process.env;
  if (
    env.QUANWEN_PREVIEW !== '1' ||
    env.NODE_ENV === 'production' ||
    env.RENDER ||
    env.VERCEL ||
    env.RENDER_SERVICE_ID
  ) {
    return {
      ok: false,
      error: '實測只允許在 QUANWEN_PREVIEW=1 的本機測試環境執行。',
    };
  }
  if (!providerStatus().some((p) => p.model === model && p.ready)) {
    return { ok: false, model, error: '設定不完整或未啟用，未送出請求。' };
  }

  const { ZaiClient, ZaiError } = api('./dist/ai-audit/zai.client.js');
  const { batchSize, comparisonSystem, promptCases, decodeBatch, metrics, deck } = api(
    './dist/admin/calibration-cases.js',
  );
  const input = promptCases(0).map(({ n, title, seconds, count, answer, check }) =>
    JSON.stringify([n, title, seconds, count, answer, check]),
  );
  const prompt =
    '共 ' +
    batchSize +
    ' 筆。results 必須完整包含 1 到 ' +
    batchSize +
    ' 每個序號各一次。每行依序是序號、題意、秒數、次數、回答、檢核答案。\n' +
    input.join('\n');
  const start = Date.now();
  const cache = env.ZAI_CACHE_DISABLED;
  try {
    env.ZAI_CACHE_DISABLED = 'true';
    const result = await new ZaiClient().jsonChat(comparisonSystem, prompt, {
      model,
      promptKey: COMPARISON,
      maxRetries: 0,
      cache: false,
      temperature: 0.1,
      maxTokens: 640,
      totalTimeoutMs: 48000,
    });
    const scores = metrics(
      decodeBatch(result).map(({ n, verdict }) => ({
        label: deck[n - 1].label,
        verdict,
      })),
    );
    const decided = scores.valid + scores.invalid - scores.manual;
    return {
      ok: true,
      mode: 'synthetic-batch',
      model,
      latencyMs: Date.now() - start,
      samples: batchSize,
      decided,
      correct: decided - scores.falsePass - scores.falseReject,
      manual: scores.manual,
      falsePass: scores.falsePass,
      falseReject: scores.falseReject,
    };
  } catch (err) {
    return {
      ok: false,
      model,
      error: err instanceof ZaiError ? err.kind : 'invalid-batch',
      status: err instanceof ZaiError ? err.status : undefined,
    };
  } finally {
    if (cache === undefined) delete env.ZAI_CACHE_DISABLED;
    else env.ZAI_CACHE_DISABLED = cache;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    api('@nestjs/common').Logger.overrideLogger(false);
    const result = await check(process.argv.slice(2));
    console.log(JSON.stringify(result, null, 2));
    if (result.ok === false) process.exitCode = 1;
  } catch {
    console.error('無法執行檢查，請先執行 pnpm --filter api build 並確認編譯結果。');
    process.exitCode = 1;
  }
}
