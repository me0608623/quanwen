export const INSIGHT_MODELS = ['glm-4.7-flash', 'glm-4.5-flash'] as const;
export type InsightModel = (typeof INSIGHT_MODELS)[number];
export const DEFAULT_INSIGHT_MODEL = INSIGHT_MODELS[0];

// Keep the original report slots for existing readers. report_type is varchar(16).
const reportSuffix: Record<InsightModel, string> = {
  'glm-4.7-flash': '',
  'glm-4.5-flash': ':45',
};

export function reportSlot(type: 'simple' | 'detailed', model: InsightModel = DEFAULT_INSIGHT_MODEL) {
  return type + reportSuffix[model];
}
