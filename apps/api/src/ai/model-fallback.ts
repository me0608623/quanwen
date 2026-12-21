import { CF, OR, providerConfig, type FreeResultModel } from './provider-catalog';
import { runtime } from '../common/runtime-signals';
import { Logger } from '@nestjs/common';
import { ZaiError, type ZaiClient } from '../ai-audit/zai.client';
import { type SurveyModel } from './survey-models';

const primary = 'glm-4.7-flash';
const backup = 'glm-4.5-flash';
const log = new Logger('SurveyModel');
const retryAt = new WeakMap<ZaiClient, number>();

type Attempt = { model: string; totalTimeoutMs?: number; maxRetries?: number };
type ModelResult<M extends string, T> = {
  value: T;
  model: M | typeof backup;
  requestedModel?: SurveyModel;
};

function recoverable(error: unknown): error is ZaiError {
  if (!(error instanceof ZaiError)) return false;
  // Invalid credentials, exhausted account quotas and bad input need correction.
  if (error.status === 429) return !['1113', '1308'].includes(error.providerCode ?? '');
  return error.status === 408 || error.retryable || error.kind === 'parse';
}

/** One logical operation and one deadline, regardless of the number of models used. */
export async function withModelFallback<M extends string, T>(
  client: ZaiClient,
  requested: M,
  invoke: (options: Attempt) => Promise<T>,
  budgetMs = 105_000,
): Promise<ModelResult<M, T>> {
  async function run(options: Attempt) {
    const fallback = options.model !== requested;
    try {
      const value = await invoke(options);
      runtime.attempt(options.model, 'ok', fallback);
      return value;
    } catch (error) {
      runtime.attempt(options.model, error instanceof ZaiError && error.status === 429 ? 'limited'
        : error instanceof ZaiError && error.kind === 'timeout' ? 'timeout' : 'failed', fallback);
      throw error;
    }
  }
  if (requested !== primary) {
    const value = await run(requested === backup
      ? { model: requested, totalTimeoutMs: budgetMs }
      : { model: requested });
    return { value, model: requested };
  }

  const deadline = Date.now() + budgetMs;
  const cooling = Date.now() < (retryAt.get(client) ?? 0);
  const primaryBudget = Math.min(30_000, Math.floor(budgetMs / 2));
  const tryPrimary = async () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new ZaiError('timeout', 'request deadline exceeded', 1);
    try {
      const value = await run({ model: primary, totalTimeoutMs: Math.min(primaryBudget, remaining), maxRetries: 0 });
      return { value, model: requested };
    } catch (err) {
      if (recoverable(err) && (err.status === 429 || err.kind === 'timeout')) {
        // Avoid a new burst from overlapping survey operations. Never store prompts here.
        retryAt.set(client, Math.max(retryAt.get(client) ?? 0, Date.now() + Math.max(45_000, err.retryAfterMs)));
      }
      throw err;
    }
  };
  if (!cooling) {
    try {
      return await tryPrimary();
    } catch (err) {
      if (!recoverable(err)) throw err;
      log.warn('GLM-4.7-Flash unavailable (' + (err.status ?? err.kind) + '), switching to GLM-4.5-Flash');
    }
  }
  const totalTimeoutMs = deadline - Date.now();
  if (totalTimeoutMs <= 0) throw new ZaiError('timeout', 'request deadline exceeded', 1);
  // During cooldown a *new* operation starts with 4.5. If 4.5 also stalls,
  // reserve time to try 4.7 once after recovery. Never cycle between models.
  const reserve = cooling && (retryAt.get(client) ?? 0) + primaryBudget <= deadline ? primaryBudget : 0;
  try {
    const value = await run({ model: backup, totalTimeoutMs: totalTimeoutMs - reserve });
    return { value, model: backup, requestedModel: primary };
  } catch (err) {
    if (!cooling || !recoverable(err)) throw err;
    const readyAt = Math.max(retryAt.get(client) ?? 0, Date.now() + err.retryAfterMs);
    if (reserve <= 0 || readyAt + Math.min(reserve, 5_000) > deadline) throw err;
    const wait = readyAt - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    if (Date.now() < (retryAt.get(client) ?? 0) || deadline <= Date.now()) throw err;
    log.warn('GLM-4.5-Flash unavailable, trying recovered GLM-4.7-Flash once');
    return tryPrimary();
  }
}

type Plan = 'check' | 'author' | 'analysis';
const cooldowns = new WeakMap<ZaiClient, Map<string, number>>();

/** Only design and aggregate analysis use external providers. Never route individual verdicts here. */
export async function routeFree<T>(
  client: ZaiClient,
  requested: SurveyModel,
  plan: Plan,
  invoke: (attempt: Attempt) => Promise<T>,
): Promise<{ value: T; model: FreeResultModel; requestedModel?: SurveyModel }> {
  const cloud = !!providerConfig(CF);
  const router = !!providerConfig(OR);
  if (!cloud && !router && plan !== 'check') return withModelFallback(client, requested, invoke);

  const until = cooldowns.get(client) ?? new Map<string, number>();
  cooldowns.set(client, until);
  const now = Date.now();
  const short = plan === 'check';
  const deadline = now + (short ? 19_000 : 100_000);
  const order: FreeResultModel[] = [requested];
  if (cloud) order.push(CF);
  if (requested === primary) order.push(backup);
  if (router) order.push(OR);
  const candidates = order.filter(m => (until.get(m) ?? 0) <= now &&
    (m !== primary || (retryAt.get(client) ?? 0) <= now));
  let last = new ZaiError('timeout', 'No provider available', 0);
  for (const [index, model] of candidates.entries()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const left = candidates.length - index - 1;
    const totalTimeoutMs = Math.min(short ? 8000 : 35_000, remaining - left * (short ? 3500 : 18000));
    if (totalTimeoutMs <= 0) continue;
    const fallback = model !== requested;
    try {
      const value = await invoke({ model, totalTimeoutMs, maxRetries: 0 });
      runtime.attempt(model, 'ok', fallback);
      return { value, model, ...(fallback && { requestedModel: requested }) };
    } catch (err) {
      if (!(err instanceof ZaiError)) throw err;
      last = err;
      const limited = err.status === 429;
      const timedOut = err.kind === 'timeout';
      runtime.attempt(model, limited ? 'limited' : timedOut ? 'timeout' : 'failed', fallback);
      if (limited || timedOut || err.kind === 'http_401' || err.status === 402) {
        const next = Date.now() + Math.max(45_000, err.retryAfterMs);
        until.set(model, Math.max(next, until.get(model) ?? 0));
      }
      if (!limited && err.kind !== 'http_401' && err.status !== 402 && err.status !== 404 && !recoverable(err)) throw err;
      log.warn('free_route ' + JSON.stringify({ plan, model, reason: err.status ?? err.kind }));
    }
  }
  throw last;
}
