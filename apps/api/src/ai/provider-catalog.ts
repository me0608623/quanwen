import type { SurveyModel } from './survey-models';

// These identifiers are internal results, never accepted as user-supplied model names.
export const CF = 'cf-qwen3.8-27b';
export const OR = 'or-glm-5.3-free';
export const NV = 'nv-nemotron-lightning';
export const LOCAL = 'local-checks';
export const COMPARISON = 'quality_audit.screen_comparison';
export type FreeResultModel = SurveyModel | typeof CF | typeof OR;
const authoring = new Set([
  'surveys.ai_draft',
  'surveys.question_regen',
  'surveys.improve',
  'attention-check',
  'pre-review',
  'statistics-interpretation',
  'survey-insights-aggregate',
]);
export const deepSeekExtension = {
  provider: 'DeepSeek',
  model: 'deepseek-flash',
  mode: 'paid-disabled',
} as const; // Deliberately no client, token lookup or route in the free pool.

export function providerConfig(model: string) {
  const e = process.env;
  if (model === CF) {
    const account = e.CLOUDFLARE_ACCOUNT_ID?.trim();
    const token = e.CLOUDFLARE_AI_API_TOKEN?.trim();
    // Workers Paid bills overages. Only allow an explicitly designated Workers Free account.
    if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token || e.CLOUDFLARE_AI_FREE_PLAN !== '1') return;
    return {
      token,
      model: '@cf/qwen/qwen3.8-27b',
      url: 'https://api.cloudflare.com/client/v4/accounts/' + account + '/ai/v1/chat/completions',
      extra: { reasoning_effort: 'low' },
    };
  }
  if (model === OR) {
    const token = e.OPENROUTER_API_KEY?.trim();
    if (!token) return;
    return {
      token,
      url: 'https://openrouter.ai/api/v1/chat/completions',
      model: 'z-ai/glm-5.3:free',
      extra: {
        provider: { data_collection: 'deny', ignore: ['Nvidia'], max_price: { prompt: 0, completion: 0 } },
      },
    };
  }
  if (model === NV) {
    const token = e.NVIDIA_API_KEY?.trim();
    if (!token || e.NVIDIA_INTERNAL_EVAL !== '1' || e.QUANWEN_PREVIEW !== '1') return;
    return {
      token,
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      extra: { chat_template_kwargs: { enable_thinking: false } },
    };
  }
}

export function externalRoute(model: string, key?: string) {
  if (key !== COMPARISON && (model === NV || !authoring.has(key ?? ''))) return;
  return providerConfig(model);
}

export function comparisonModels() {
  return [CF, OR, NV].filter((model) => providerConfig(model));
}

export function providerStatus() {
  const glm = !!process.env.ZAI_API_KEY?.trim();
  return [
    { provider: 'Z.ai', model: 'glm-4.7-flash', ready: glm, mode: 'preferred' },
    { provider: 'Z.ai', model: 'glm-4.5-flash', ready: glm, mode: 'preferred' },
    { provider: 'Cloudflare', model: CF, ready: !!providerConfig(CF), mode: 'free' },
    { provider: 'OpenRouter', model: OR, ready: !!providerConfig(OR), mode: 'free' },
    { provider: 'NVIDIA', model: NV, ready: !!providerConfig(NV), mode: 'evaluation' },
    { ...deepSeekExtension, ready: false },
    { provider: '券問', model: LOCAL, ready: true, mode: 'local' },
  ];
}
