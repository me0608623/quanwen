import { z } from 'zod';

const text = z.string().trim().min(1);
const score = z.number().min(0).max(100);
const option = z.object({ label: text.max(300) });

export const AttentionChecksSchema = z.object({
  checks: z.array(z.object({
    insertAfterIndex: z.number().int().positive(),
    question: z.object({
      type: z.enum(['single_choice', 'text']),
      title: text.max(1000),
      options: z.array(option.or(text.max(300).transform(label => ({ label })))).max(50).nullish(),
      correctValue: text,
      kind: z.enum(['instruction', 'common_sense', 'arithmetic', 'situational']),
      reasoning: z.string().default(''),
    }).refine(q => {
      if (q.type === 'text') return true;
      const labels = q.options?.map(o => o.label) ?? [];
      return labels.length >= 2 && new Set(labels).size === labels.length && labels.includes(q.correctValue);
    }),
  })).min(1).max(2),
});

export const PreReviewSchema = z.object({
  decision: z.enum(['approve', 'approve_with_changes', 'reject']),
  score,
  redFlags: z.array(z.object({
    severity: z.enum(['high', 'medium', 'low']),
    issue: text,
    questionIndex: z.number().int().nullish(),
    suggestedFix: z.string().default(''),
  })),
  warnings: z.array(text),
  compliments: z.array(text),
  estimatedCompletionRate: score,
  hasAntiCheatMechanism: z.boolean(),
  summaryForSurveyor: text,
});
