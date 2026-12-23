import { CF, OR, providerConfig, type FreeResultModel } from './provider-catalog';
import { runtime } from '../common/runtime-signals';
import { Logger } from '@nestjs/common';
import { ZaiError, type ZaiClient } from '../ai-audit/zai.client';
import { type SurveyModel } from './survey-models';

const primary = 'glm-4.7-flash';
const backup = 'glm-4.5-flash';
const log = new Logger('SurveyModel');
const retryAt = new WeakMap<ZaiClient, number>();
// No raw errors, payloads or keys. Only consecutive, recent provider failures trip the circuit.
const health = new WeakMap<ZaiClient, Map<string, { streak: number; at: number; until: number }>>();
export function modelHealth(client: ZaiClient | undefined, model: string) {
  const item = client && health.get(client)?.get(model);
  const now = Date.now();
  const until = Math.max(item?.until ?? 0, client && model === primary ? retryAt.get(client) ?? 0 : 0);
  return {
    coolingSeconds: Math.max(0, Math.ceil((until - now) / 1000)),
    recentFailures: item && now - item.at < 300_000 ? item.streak : 0,
  };
}
function recordHealth(client: ZaiClient, model: string, error?: ZaiError) {
  const items = health.get(client) ?? new Map();
  health.set(client, items);
  const now = Date.now();
  const prev = items.get(model);
  if (!error) {
    if (!prev || prev.until <= now) items.delete(model);
    return;
  }
  const immediate = error.status === 429 || error.kind === 'timeout' || error.kind === 'http_401' || error.status === 402;
  if (!immediate && !recoverable(error)) return;
  const streak = (prev && now - prev.at < 300_000 ? prev.streak : 0) + 1;
  const delay = immediate ? Math.max(45_000, error.retryAfterMs) : streak >= 3 ? 60_000 : 0;
  const until = Math.max(prev?.until ?? 0, delay ? now + delay : 0);
  items.set(model, {streak, at: now, until});
  if (model === primary && until > now) retryAt.set(client, Math.max(until, retryAt.get(client) ?? 0));
}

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
      if (options.model === primary) recordHealth(client, primary);
      runtime.attempt(options.model, 'ok', fallback);
      return value;
    } catch (error) {
      if (options.model === primary && recoverable(error)) recordHealth(client, primary, error);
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
    const value = await run({ model: primary, totalTimeoutMs: Math.min(primaryBudget, remaining), maxRetries: 0 });
    return { value, model: requested };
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
    // A malformed response is not a transient transport failure. Do not hold the
    // user for a full cooldown just to retry an invalid result on another model.
    if (!cooling || !recoverable(err) || err.kind === 'parse') throw err;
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

// Separate the short checks from longer reports. Never retain prompts or answers.
type Load = { active: number; samples: { at: number; ms: number; ok: boolean }[] };
const load = new WeakMap<ZaiClient, Map<string, Load>>();
function windowFor(client: ZaiClient, model: string, plan: Plan) {
  const byTask = load.get(client) ?? new Map<string, Load>();
  load.set(client, byTask);
  const key = plan + ':' + model;
  const item = byTask.get(key) ?? { active: 0, samples: [] };
  item.samples = item.samples.filter(s => Date.now()-s.at < 60_000).slice(-12);
  byTask.set(key,item);
  return item;
}
export function routingLoad(client: ZaiClient | undefined, model: string) {
  if (!client) return 0;
  return (['author','analysis','check'] as const).reduce((n,p)=>n+windowFor(client,model,p).active,0);
}
function penalty(client: ZaiClient, model: string, plan: Plan) {
  const { samples } = windowFor(client,model,plan);
  const busy = Math.max(0,routingLoad(client,model)-1)*2;
  if (samples.length < 3) return busy;
  const good = samples.filter(s=>s.ok);
  const latency = good.reduce((sum,s)=>sum+s.ms,0)/Math.max(1,good.length);
  return busy + 5*(1-good.length/samples.length) + Math.min(3,latency/(plan==='check'?3000:12000));
}
async function measured<T>(client: ZaiClient,plan: Plan,options: Attempt,invoke:(opt:Attempt)=>Promise<T>) {
  const item=windowFor(client,options.model,plan);
  const start=Date.now();
  item.active++;
  let ok=false;
  try {
    const value=await invoke(options);
    ok=true;
    return value;
  } finally {
    item.active--;
    item.samples.push({at:Date.now(),ms:Math.max(0,Date.now()-start),ok});
    if(item.samples.length>12)item.samples.shift();
  }
}


/** Only design and aggregate analysis use external providers. Never route individual verdicts here. */
export async function routeFree<T>(
  client: ZaiClient,
  requested: SurveyModel,
  plan: Plan,
  invoke: (attempt: Attempt) => Promise<T>,
): Promise<{ value: T; model: FreeResultModel; requestedModel?: SurveyModel }> {
  const cloud = !!providerConfig(CF);
  const router = !!providerConfig(OR);
  const run = (opt: Attempt) => measured(client,plan,opt,invoke);
  if (!cloud && !router && plan !== 'check' && !modelHealth(client,backup).coolingSeconds &&
    (requested !== primary || penalty(client,primary,plan) <= penalty(client,backup,plan)+1)) {
    return withModelFallback(client, requested, async options=>{
      try {
        const value=await run(options);
        if(options.model===backup)recordHealth(client,backup);
        return value;
      } catch (err) {
        if(options.model===backup&&err instanceof ZaiError)recordHealth(client,backup,err);
        throw err;
      }
    });
  }

  const now = Date.now();
  const short = plan === 'check';
  const deadline = now + (short ? 19_000 : 100_000);
  const order: FreeResultModel[] = [requested];
  if (cloud) order.push(CF);
  if (requested === primary) order.push(backup);
  if (router) order.push(OR);
  const candidates = order.filter(m => !modelHealth(client, m).coolingSeconds)
    .map((model,index)=>({model,score:index+penalty(client,model,plan)}))
    .sort((a,b)=>a.score-b.score)
    .map(entry=>entry.model);
  let last = new ZaiError('timeout', 'No provider available', 0);
  for (const [index, model] of candidates.entries()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const left = candidates.length - index - 1;
    const totalTimeoutMs = Math.min(short ? 8000 : 35_000, remaining - left * (short ? 3500 : 18000));
    if (totalTimeoutMs <= 0) continue;
    const fallback = model !== requested;
    try {
      const value = await run({ model, totalTimeoutMs, maxRetries: 0 });
      recordHealth(client, model);
      runtime.attempt(model, 'ok', fallback);
      return { value, model, ...(fallback && { requestedModel: requested }) };
    } catch (err) {
      if (!(err instanceof ZaiError)) throw err;
      last = err;
      const limited = err.status === 429;
      const timedOut = err.kind === 'timeout';
      runtime.attempt(model, limited ? 'limited' : timedOut ? 'timeout' : 'failed', fallback);
      recordHealth(client, model, err);
      if (!limited && err.kind !== 'http_401' && err.status !== 402 && err.status !== 404 && !recoverable(err)) throw err;
      log.warn('free_route ' + JSON.stringify({ plan, model, reason: err.status ?? err.kind }));
    }
  }
  throw last;
}
