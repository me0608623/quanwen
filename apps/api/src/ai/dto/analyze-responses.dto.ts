import { SurveyModelSchema } from '../survey-models';
import { z } from 'zod';

export const AiAnalyzeResponsesSchema = z.object({
  model: SurveyModelSchema.optional(),
  surveyId: z.string().uuid(),
  reportType: z.enum(['simple', 'detailed']).default('simple'),
});

export type AiAnalyzeResponsesDto = z.infer<typeof AiAnalyzeResponsesSchema>;
