import { INSIGHT_MODELS } from '../insight-models';
import { z } from 'zod';

export const AiAnalyzeResponsesSchema = z.object({
  model: z.enum(INSIGHT_MODELS).optional(),
  surveyId: z.string().uuid(),
  reportType: z.enum(['simple', 'detailed']).default('simple'),
});

export type AiAnalyzeResponsesDto = z.infer<typeof AiAnalyzeResponsesSchema>;
