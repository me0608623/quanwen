import { z } from 'zod';

const text = z.string().trim().min(1);
const score = z.number().min(0).max(100);
// The model proposes a topic and position only. Respondents must be able to
// derive the answer from the question itself, independent of prior answers.
export const AttentionChecksSchema = z.object({
  checks: z.array(z.object({
    insertAfterIndex: z.number().int().positive(),
    event: text.max(20).regex(/^[\p{L}\p{N} ・·-]+$/u),
    detail: z.enum(['room', 'time']),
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
