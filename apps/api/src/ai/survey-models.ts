import { z } from 'zod';

export const SURVEY_MODELS = ['glm-4.7-flash', 'glm-4.5-flash'] as const;
export type SurveyModel = (typeof SURVEY_MODELS)[number];
export const DEFAULT_SURVEY_MODEL = SURVEY_MODELS[0];

export const SurveyModelSchema = z.enum(SURVEY_MODELS);
export const DesignModelQuery = z.object({ model: SurveyModelSchema.default(DEFAULT_SURVEY_MODEL) });

export const AttentionQuery = DesignModelQuery.extend({ source: z.enum(['auto', 'local']).default('auto') });

// Existing surveys and platform-controlled reviews retain the server's audit model.
export function reviewModel(survey: {
  type: string;
  aiReviewEnabled: boolean;
  aiReviewModel: string | null;
}, serverModel: string) {
  if (survey.type !== 'standard' || !survey.aiReviewEnabled) return serverModel;
  return SURVEY_MODELS.find(model => model === survey.aiReviewModel) ?? serverModel;
}

// Keep the original report slots for existing readers. report_type is varchar(16).
const reportSuffix: Record<SurveyModel, string> = {
  'glm-4.7-flash': '',
  'glm-4.5-flash': ':45',
};

export function reportSlot(type: 'simple' | 'detailed', model: SurveyModel = DEFAULT_SURVEY_MODEL) {
  return type + reportSuffix[model];
}
