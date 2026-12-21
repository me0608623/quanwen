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
