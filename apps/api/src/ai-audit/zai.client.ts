import { maskIdentifiers, redactPayload } from '../common/pii';
import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { createHash } from 'crypto';
import { zaiTelemetry } from './telemetry';
import { DEFAULT_SURVEY_MODEL, SURVEY_MODELS } from '../ai/survey-models';
import { CF, OR, NV, externalRoute } from '../ai/provider-catalog';
import { RedisCache } from './redis-cache';

// Decode JSON escapes before masking. Do not cache malformed JSON or include its contents in errors.
function safeCompletion(content: string, json: boolean) {
  if (!json) return { text: maskIdentifiers(content), cacheable: true };
  const match = content.match(/^\s*(?:\x60\x60\x60(?:json)?\s*)?([\[{][\s\S]*[\]}])(?:\s*\x60\x60\x60)?\s*$/i);
  if (match) {
    try {
      const parsed = JSON.parse(match[1]);
      const cleaned = JSON.stringify(redactPayload(parsed));
      return { text: cleaned === JSON.stringify(parsed) ? content : cleaned, cacheable: true };
    } catch { /* The caller handles invalid output. */ }
  }
  return { text: maskIdentifiers(content), cacheable: false };
}

interface ZaiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ZaiChatRequest {
  model: string;
  messages: ZaiMessage[];
  temperature?: number;
  max_tokens?: number;
  response_format?: { type: 'json_object' | 'text' };
  // glm-5.1 等推理模型預設會生成大量 reasoning_content（一次呼叫可達 25s+），
  // 關閉後同樣品質但快 4~5 倍。type:'disabled' 跳過思考鏈。
  thinking?: { type: 'enabled' | 'disabled' };
}

interface ZaiChatResponse {
  model?: string;
  id: string;
  choices: Array<{
    message: { role: string; content: string };
    finish_reason: string;
  }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export type ZaiErrorKind =
  | 'timeout'
  | 'http_5xx'
  | 'http_4xx'
  | 'http_401'
  | 'network'
  | 'parse';

function providerErrorCode(body: string): string | undefined {
  try {
    const code: unknown = JSON.parse(body)?.error?.code;
    if ((typeof code === 'string' || typeof code === 'number') && /^\d{4}$/.test(String(code))) {
      return String(code);
    }
  } catch {
    // A gateway may send HTML instead of a Z.ai error.
  }
  return undefined;
}

export class ZaiError extends Error {
  readonly kind: ZaiErrorKind;
  readonly status?: number;
  readonly attempts: number;

  constructor(
    kind: ZaiErrorKind,
    message: string,
    attempts: number,
    status?: number,
    readonly providerCode?: string,
    readonly retryAfterMs = 0,
  ) {
    super(message);
    this.name = 'ZaiError';
    this.kind = kind;
    this.status = status;
    this.attempts = attempts;
  }

  /** 429 只重試暫時過載，不重試額度或方案限制。 */
  get retryable(): boolean {
    if (this.status === 429) return this.providerCode === '1305';
    return this.kind === 'timeout' || this.kind === 'http_5xx' || this.kind === 'network';
  }
}

interface ZaiTelemetry {
  model: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  finishReason: string;
  attempts: number;
  promptKey?: string;     // Phase II.5: 哪支 prompt 用的
  promptVersion?: string;
}

const DEFAULT_TIMEOUT_MS = 60_000; // 推理模型較慢，給足單次完成的時間(避免被 abort 後狂重試)
const DEFAULT_MAX_RETRIES = 2; // 共嘗試 1 + 2 = 3 次
const RETRY_BASE_MS = 500;

const DEFAULT_CACHE_TTL_MS = 5 * 60_000; // 5 分鐘
const DEFAULT_CACHE_MAX_ENTRIES = 200;

interface CacheEntry {
  content: string;
  expiresAt: number;
}

/**
 * 簡易 LRU：用 Map 的 insertion-order 特性實作。
 * - get 命中 → 把 key 移到 Map 尾端（最新）
 * - set 超過 max → 刪掉 Map 第一個 key（最舊）
 *
 * 注意：這是 in-memory，每個 Node 進程獨立；多實例部署時不共享。
 * 對 SaaS 平台 stats 摘要這類「同輸入短時間內可能被多次查詢」的場景仍有效。
 */
class ZaiCache {
  private map = new Map<string, CacheEntry>();
  constructor(
    private readonly max: number,
    private readonly ttlMs: number,
  ) {}

  get(key: string): string | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // LRU：移到 Map 尾端
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.content;
  }

  set(key: string, content: string): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { content, expiresAt: Date.now() + this.ttlMs });
    if (this.map.size > this.max) {
      const firstKey = this.map.keys().next().value;
      if (firstKey !== undefined) this.map.delete(firstKey);
    }
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

@Injectable()
export class ZaiClient {
  private readonly logger = new Logger(ZaiClient.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  /** 例行調用（草稿/建議/洞察）用的便宜模型；關鍵審核仍用 this.model。可用 ZAI_ROUTINE_MODEL 覆寫。 */
  readonly routineModel: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly thinkingDisabled: boolean;
  private readonly cacheEnabled: boolean;
  private readonly cache: ZaiCache;
  private readonly l2: RedisCache | null;

  constructor() {
    this.baseUrl = process.env.ZAI_BASE_URL ?? 'https://api.z.ai/api/paas/v4';
    this.apiKey = process.env.ZAI_API_KEY?.trim() ?? '';
    this.model = process.env.ZAI_MODEL ?? 'glm-5.1';
    this.routineModel = process.env.ZAI_ROUTINE_MODEL ?? 'glm-4.6';
    this.timeoutMs = parseInt(process.env.ZAI_TIMEOUT_MS ?? String(DEFAULT_TIMEOUT_MS), 10);
    this.maxRetries = parseInt(process.env.ZAI_MAX_RETRIES ?? String(DEFAULT_MAX_RETRIES), 10);
    // 預設關閉推理鏈(快 4~5 倍);要恢復深度推理設 ZAI_ENABLE_THINKING=true
    this.thinkingDisabled = process.env.ZAI_ENABLE_THINKING !== 'true';

    const ttlMs = parseInt(process.env.ZAI_CACHE_TTL_MS ?? String(DEFAULT_CACHE_TTL_MS), 10);
    const cacheMax = parseInt(
      process.env.ZAI_CACHE_MAX ?? String(DEFAULT_CACHE_MAX_ENTRIES),
      10,
    );
    this.cacheEnabled = process.env.ZAI_CACHE_DISABLED !== 'true' && ttlMs > 0;
    this.cache = new ZaiCache(cacheMax, ttlMs);

    // Phase II.10: Redis L2（跨進程共享）。沒設 URL / 沒裝 ioredis → 自動降級為 in-memory only
    const redisUrl = process.env.ZAI_REDIS_URL ?? process.env.REDIS_URL;
    this.l2 = this.cacheEnabled && redisUrl ? new RedisCache(redisUrl, ttlMs) : null;

    if (!this.apiKey) {
      // 不在 constructor throw — service 在 prod 環境若沒設仍可走 fallback path
      // 真正 chat 時才檢查
      this.logger.warn('ZAI_API_KEY 未設定；LLM 呼叫會直接 throw ZaiError(http_401)');
    }
  }

  /** Cache key = sha256(model + temperature + messages + jsonMode)。temperature 影響輸出，必須納入 key */
  private cacheKey(messages: ZaiMessage[], options: { temperature?: number; jsonMode?: boolean; model?: string }): string {
    const payload = JSON.stringify({
      model: options.model ?? this.model,
      temperature: options.temperature ?? 0.3,
      privacyVersion: 2,
      jsonMode: options.jsonMode ?? false,
      messages,
    });
    return createHash('sha256').update(payload).digest('hex');
  }

  /** 強制清空 cache（測試用 / 手動 cache invalidation） */
  clearCache(): void {
    this.cache.clear();
  }

  /** 關鍵審核用的高品質模型（= ZAI_MODEL，預設 glm-5.1）。例行調用不傳則走 routineModel。 */
  get auditModel(): string {
    return this.model;
  }

  async chat(
    messages: ZaiMessage[],
    options: {
      temperature?: number;
      maxTokens?: number;
      jsonMode?: boolean;
      cache?: boolean;
      totalTimeoutMs?: number;
      maxRetries?: number;
      thinking?: 'enabled' | 'disabled';  // 覆寫全域 ZAI_ENABLE_THINKING 設定
      model?: string;        // per-call 覆寫模型（例行調用傳便宜模型）
      promptKey?: string;     // Phase II.5: telemetry 用
      promptVersion?: string;
    } = {},
  ): Promise<string> {
    // 預設用便宜的 routineModel；關鍵審核呼叫端傳 model: this.zai.auditModel 維持高品質
    const target = options.model ?? '';
    const external = [CF, OR, NV].includes(target);
    const route = external ? externalRoute(target, options.promptKey) : undefined;
    if ((external && !route) || /^deepseek/i.test(target)) throw new ZaiError('http_401', 'Model unavailable', 0);
    const reqModel = route ? target : process.env.QUANWEN_PREVIEW === '1'
      ? SURVEY_MODELS.find(model => model === options.model) ?? DEFAULT_SURVEY_MODEL
      : options.model ?? this.routineModel;
    const telemetryOptions = { promptKey: options.promptKey, promptVersion: options.promptVersion, model: reqModel };
    if (!route && !this.apiKey) {
      const e = new ZaiError('http_401', 'ZAI_API_KEY 未設定', 0);
      this.recordErrorTelemetry(e, telemetryOptions);
      throw e;
    }

    // Last line of defense for auxiliary callers. Never change the caller's data.
    messages = messages.map(message => ({ ...message, content: maskIdentifiers(message.content) }));
    // Cache lookup（caller 可用 cache:false 旁路）
    const useCache = !route && this.cacheEnabled && options.cache !== false;
    const cacheK = useCache ? this.cacheKey(messages, { ...options, model: reqModel }) : null;
    if (cacheK) {
      // L1：in-memory（最快）
      const l1Hit = this.cache.get(cacheK);
      if (l1Hit !== undefined) {
        this.logger.log(
          `zai.chat CACHE_HIT(L1) model=${reqModel} key=${cacheK.slice(0, 16)} size=${this.cache.size}`,
        );
        this.recordCacheHit(telemetryOptions);
        return l1Hit;
      }
      // L2：Redis（跨進程）。命中後回填 L1
      if (this.l2) {
        const l2Hit = await this.l2.get(cacheK);
        if (l2Hit !== undefined) {
          this.logger.log(`zai.chat CACHE_HIT(L2) model=${reqModel} key=${cacheK.slice(0, 16)}`);
          this.cache.set(cacheK, l2Hit); // 回填 L1
          this.recordCacheHit(telemetryOptions);
          return l2Hit;
        }
      }
    }

    const body: ZaiChatRequest = {
      model: route?.model ?? reqModel,
      messages,
      temperature: options.temperature ?? 0.3,
      max_tokens: options.maxTokens ?? 2048,
    };
    if (options.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    // 關閉推理鏈以大幅降低延遲(per-call 可用 options.thinking 覆寫)
    const disableThinking = options.thinking
      ? options.thinking === 'disabled'
      : this.thinkingDisabled;
    if (route) Object.assign(body, route.extra);
    else if (disableThinking) {
      body.thinking = { type: 'disabled' };
    }

    const retries = route ? 0 : Math.min(options.maxRetries ?? this.maxRetries, this.maxRetries);
    const startedAt = Date.now();
    const deadline = startedAt + (options.totalTimeoutMs ?? Infinity);
    let lastError: ZaiError | null = null;

    try {
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      const timeoutMs = Math.min(this.timeoutMs, deadline - Date.now());
      if (timeoutMs <= 0) throw new ZaiError('timeout', 'request deadline exceeded', attempt - 1);
      let retryAfterMs = 0;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetch(route?.url ?? `${this.baseUrl}/chat/completions`, {
          redirect: 'error',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept-Language': 'en-US,en',
            Authorization: `Bearer ${route?.token ?? this.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) {
          const errorText = await response.text().catch(() => '<unreadable>');
          const status = response.status;
          const kind: ZaiErrorKind =
            status === 401 || status === 403
              ? 'http_401'
              : status >= 500
                ? 'http_5xx'
                : 'http_4xx';
          const code = route ? undefined : providerErrorCode(errorText);
          const message = code ? `HTTP ${status} (Z.ai ${code})` : `HTTP ${status}`;
          if (status === 429) {
            const header = response.headers?.get('retry-after')?.trim();
            if (header) {
              const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
              if (ms > 0) retryAfterMs = ms;
            }
          }
          const err = new ZaiError(kind, message, attempt, status, code, retryAfterMs);

          if (!err.retryable || attempt > retries) {
            this.logger.error(
              `AI ${reqModel} ${message} (attempt ${attempt}/${retries + 1}, kind=${kind})`,
            );
            throw err;
          }

          lastError = err;
        } else {
          const data = (await response.json()) as ZaiChatResponse;
          if (Date.now() >= deadline) throw new ZaiError('timeout', 'request deadline exceeded', attempt);
          const choice = data?.choices?.[0];
          if (route && (!choice || typeof choice.message?.content !== 'string' || !choice.message.content.trim() ||
            (target === OR && data.model !== undefined && !/^z-ai\/glm-5\.3(?:-\d+)?(?::free)?$/.test(data.model)))) {
            throw new ZaiError('parse', 'Unexpected provider response', attempt);
          }
          const { text: content, cacheable } = safeCompletion(choice?.message?.content ?? '', !!options.jsonMode);
          const finishReason = route
            ? (choice?.finish_reason === 'length' ? 'length' : 'stop')
            : choice?.finish_reason ?? 'unknown';
          const telemetry: ZaiTelemetry = {
            model: reqModel,
            latencyMs: Date.now() - startedAt,
            promptTokens: data.usage?.prompt_tokens ?? 0,
            completionTokens: data.usage?.completion_tokens ?? 0,
            totalTokens: data.usage?.total_tokens ?? 0,
            finishReason,
            attempts: attempt,
            promptKey: options.promptKey,
            promptVersion: options.promptVersion,
          };
          this.logger.log(`${route ? 'ai' : 'zai'}.chat OK ${JSON.stringify(telemetry)}`);
          zaiTelemetry.record({
            ts: Date.now(),
            promptKey: options.promptKey,
            promptVersion: options.promptVersion,
            model: reqModel,
            totalTokens: telemetry.totalTokens,
            promptTokens: telemetry.promptTokens,
            completionTokens: telemetry.completionTokens,
            latencyMs: telemetry.latencyMs,
            attempts: telemetry.attempts,
            finishReason,
            cacheHit: false,
          });

          if (!route && finishReason === 'length') {
            this.logger.warn(
              `Z.ai output truncated (finish_reason=length). Consider raising maxTokens. usage=${JSON.stringify(data.usage)}`,
            );
          }

          // Cache write — 不快取 truncated output（不完整資料快取會 mislead 後續查詢）
          if (cacheK && cacheable && finishReason !== 'length') {
            this.cache.set(cacheK, content);
            // L2 寫入 fire-and-forget — Redis 慢/掛不能拖累主流程
            if (this.l2) {
              void this.l2.set(cacheK, content);
            }
          }

          return content;
        }
      } catch (err) {

        // 已是 ZaiError（內層 throw），按其 retryable 邏輯處理
        if (err instanceof ZaiError) {
          if (!err.retryable || attempt > retries) throw err;
          lastError = err;
        } else {
          // AbortError / network error
          const isAbort = controller.signal.aborted || (err as Error)?.name === 'AbortError';
          const kind: ZaiErrorKind = isAbort ? 'timeout' : 'network';
          const message = isAbort
            ? `request exceeded ${timeoutMs}ms`
            : 'network error';
          const wrapped = new ZaiError(kind, message, attempt);
          if (attempt > retries) {
            this.logger.error(`Z.ai ${kind} after ${attempt} attempts: ${message}`);
            throw wrapped;
          }
          lastError = wrapped;
        }
      } finally {
        clearTimeout(timer);
      }

      // Give an overloaded provider more recovery time than a transport error.
      const delay = lastError?.status === 429
        ? Math.max(retryAfterMs, Math.min(30_000, 3000 * 4 ** (attempt - 1)))
        : RETRY_BASE_MS * 2 ** (attempt - 1);
      if (retryAfterMs > 60_000 || Date.now() + delay >= deadline) throw lastError;
      this.logger.warn(
        `Z.ai retry in ${delay}ms (attempt ${attempt}/${retries + 1}, last=${lastError?.kind})`,
      );
      await new Promise((r) => setTimeout(r, delay));
    }

    // 不會到這（loop 內每條路徑都 throw 或 return），但 TS narrow 用
    throw lastError ?? new ZaiError('network', 'unreachable', 0);
    } catch (err) {
      // 任何 terminal ZaiError 在這集中記錄一次 telemetry 後 rethrow
      if (err instanceof ZaiError) {
        this.recordErrorTelemetry(err, telemetryOptions, Date.now() - startedAt);
      }
      throw err;
    }
  }

  private recordCacheHit(options: { promptKey?: string; promptVersion?: string; model?: string }): void {
    zaiTelemetry.record({
      ts: Date.now(),
      promptKey: options.promptKey,
      promptVersion: options.promptVersion,
      model: options.model,
      totalTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      attempts: 0,
      finishReason: 'cache_hit',
      cacheHit: true,
    });
  }

  /** shutdown / 測試用：關閉 L2 連線 */
  async closeL2(): Promise<void> {
    await this.l2?.close();
  }

  private recordErrorTelemetry(
    err: ZaiError,
    options: { promptKey?: string; promptVersion?: string; model: string },
    latencyMs = 0,
  ): void {
    zaiTelemetry.record({
      ts: Date.now(),
      promptKey: options.promptKey,
      promptVersion: options.promptVersion,
      model: options.model,
      totalTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      latencyMs,
      attempts: err.attempts,
      finishReason: err.status === 429 ? 'rate_limit' : 'error',
      errorKind: err.kind,
      cacheHit: false,
    });
  }

  async jsonChat<T>(
    systemPrompt: string,
    userPrompt: string,
    options: {
      thinking?: 'enabled' | 'disabled';
      temperature?: number;
      maxTokens?: number;
      cache?: boolean;
      totalTimeoutMs?: number;
      maxRetries?: number;
      model?: string;        // per-call 覆寫模型（例行調用傳便宜模型）
      promptKey?: string;
      promptVersion?: string;
    } = {},
  ): Promise<T> {
    // 強化 system prompt 確保 LLM 回 JSON 而不是 markdown
    const enforcedSystem =
      `${systemPrompt}\n\n` +
      '⚠️ 重要：你的回應**必須**是合法 JSON，直接以 { 開頭、以 } 結尾，' +
      '不可包含 markdown code fence、解釋文字或其他內容。';

    const content = await this.chat(
      [
        { role: 'system', content: enforcedSystem },
        { role: 'user', content: userPrompt },
      ],
      // GLM-5.1 reasoning 會吃 token，需要 8000+
      { ...options, maxTokens: options.maxTokens ?? 8000, jsonMode: true },
    );

    const text = content.trim();
    const json = text.startsWith('[') || text.startsWith('{') ? text
      : text.match(/\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60/i)?.[1] ?? text.match(/[\[{][\s\S]*[\]}]/)?.[0];
    try {
      if (json) return redactPayload(JSON.parse(json)) as T;
    } catch { /* Parse exceptions may contain snippets of the original completion. */ }
    this.logger.error('Z.ai JSON parse failed (' + content.length + ' chars)');
    throw new ZaiError('parse', 'AI 回應無法解析為 JSON', 1);
  }
}

/**
 * 給呼叫端用的 helper：把 ZaiError 轉成 Nest HTTP exception。
 * service 通常不需用這個（會走自己的 fallback），但 controller 直接 expose AI 時可用。
 */
export function zaiErrorToHttp(err: unknown): never {
  if (err instanceof ZaiError) {
    throw new InternalServerErrorException(
      `AI 服務暫時無法使用（${err.kind}，attempts=${err.attempts}）`,
    );
  }
  throw err;
}
