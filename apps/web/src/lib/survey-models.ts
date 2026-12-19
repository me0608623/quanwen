export const SURVEY_MODELS = {
  'glm-4.7-flash': 'GLM-4.7-Flash',
  'glm-4.5-flash': 'GLM-4.5-Flash',
} as const;
export type SurveyModel = keyof typeof SURVEY_MODELS;
export const DEFAULT_SURVEY_MODEL: SurveyModel = 'glm-4.7-flash';

export function modelSwitchNote(source: { model?: SurveyModel; requestedModel?: SurveyModel }) {
  return source.requestedModel && source.model && source.requestedModel !== source.model
    ? SURVEY_MODELS[source.requestedModel] + ' 暫時無法使用，已自動切換至免費 ' + SURVEY_MODELS[source.model] + '。'
    : '';
}

export const FREE_MODEL_HINT = '兩款模型皆免費。4.7 忙碌或逾時時會自動改用 4.5，保留原本的選擇。';
