export const SURVEY_MODELS = {
  'glm-4.7-flash': 'GLM-4.7-Flash',
  'glm-4.5-flash': 'GLM-4.5-Flash',
} as const;
export type SurveyModel = keyof typeof SURVEY_MODELS;
export const DEFAULT_SURVEY_MODEL: SurveyModel = 'glm-4.7-flash';
