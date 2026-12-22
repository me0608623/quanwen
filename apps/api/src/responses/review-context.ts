import { redactPayload } from '../common/pii';
import type { QualityBreakdown } from './quality-audit.service';

// Both review queues expose the same masked evidence, without any raw answers.
export function reviewContext(breakdown: unknown, suspiciousFlags: unknown) {
  const audit = breakdown as Partial<QualityBreakdown> | null;
  const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string') : [];
  return redactPayload({
    suspiciousFlags: [...new Set([...strings(suspiciousFlags), ...strings(audit?.flags)])],
    behaviorScore: audit?.behaviorScore ?? null,
    attentionCheck: audit?.signalScores?.attentionCheck ?? null,
    llmScore: audit?.llmScore ?? null,
    llmModel: audit?.llmModel ?? null,
    ...(audit?.secondReview && {secondReview:{
      model:audit.secondReview.model,outcome:audit.secondReview.outcome,
    }}),
    llmReasoning: audit?.llmReasoning ?? null,
    llmEvidence: strings(audit?.llmEvidence),
    manuallyApproved: (breakdown as { manuallyApproved?: boolean } | null)?.manuallyApproved === true,
  });
}
