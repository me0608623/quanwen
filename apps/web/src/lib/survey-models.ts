export const SURVEY_MODELS = {
  'glm-4.7-flash': 'GLM-4.7-Flash',
  'glm-4.5-flash': 'GLM-4.5-Flash',
} as const;
export type SurveyModel = keyof typeof SURVEY_MODELS;
export const DEFAULT_SURVEY_MODEL: SurveyModel = 'glm-4.7-flash';
export const MODEL_NAMES = {
  ...SURVEY_MODELS,
  'cf-qwen3.8-27b': 'Cloudflare · Qwen 3.8 27B',
  'or-glm-5.3-free': 'OpenRouter · GLM 5.3',
  'local-checks': '券問本地題庫',
} as const;
export type ResultModel = Exclude<keyof typeof MODEL_NAMES, 'local-checks'>;
export function preferredSlot(actual: ResultModel | undefined, preferred: SurveyModel): SurveyModel {
  return actual && actual in SURVEY_MODELS ? actual as SurveyModel : preferred;
}

export function modelSwitchNote(source: { model?: keyof typeof MODEL_NAMES; requestedModel?: SurveyModel }) {
  if (source.model === 'local-checks') return source.requestedModel
    ? '雲端模型暫時無法出題，已改用券問本地題庫。'
    : '使用券問本地題庫，未傳送至外部 AI。';
  return source.requestedModel && source.model && source.requestedModel !== source.model
    ? SURVEY_MODELS[source.requestedModel] + ' 暫時無法使用，已自動切換至免費 ' + MODEL_NAMES[source.model] + '。'
    : '';
}

export const FREE_MODEL_HINT = '依任務預選免費模型，可自行切換。服務忙碌時，系統會嘗試其他已啟用的免費模型。';

export function modelLabel(model: string) {
  if (model === 'nv-nemotron-lightning') return 'NVIDIA · Nemotron 3.5 Lightning';
  if (model === 'deepseek-flash') return 'DeepSeek Flash';
  return Object.hasOwn(MODEL_NAMES, model) ? MODEL_NAMES[model as keyof typeof MODEL_NAMES] : model;
}
