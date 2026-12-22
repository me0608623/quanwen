import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type AppDb } from '../db';
import { reviewPolicy } from '../responses/review-risk';
import { maskIdentifiers } from '../common/pii';

export const spotInput = z
  .object({
    id: z.string().uuid(),
    policy: z.literal(reviewPolicy),
    label: z.enum(['valid', 'invalid', 'uncertain']),
  })
  .strict();

// V4 IDs give a stable order unrelated to score. Select the next case on
// the server, without filtering by agreement, outcome or model confidence.
function candidate(user: string) {
  return sql`SELECT r.id,r.quality_breakdown AS audit FROM survey_responses r
    JOIN surveys s ON s.id=r.survey_id
    WHERE r.submitted_at>=now()-interval '30 days' AND r.status IN ('submitted','rewarded','rejected')
      AND r.respondent_id<>${user}::uuid AND s.surveyor_id<>${user}::uuid
      AND r.quality_breakdown->>'policy'=${reviewPolicy}
      AND r.quality_breakdown->>'originalVerdict' IN ('passed','rejected')
      AND r.quality_breakdown->>'llmModel' IS NOT NULL
      AND NOT (r.quality_breakdown ?| array['manuallyApproved','initialAi'])
      AND NOT EXISTS(SELECT 1 FROM response_appeals a WHERE a.response_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM calibration_spot_checks c WHERE c.response_id=r.id)
    ORDER BY r.id LIMIT 1`;
}
export async function nextSpot(db: AppDb, user: string) {
  const [row] = (
    await db.execute<{
      id: string;
      audit: { llmEvidence?: unknown; signalScores?: Record<string, unknown> };
    }>(candidate(user))
  ).rows;
  if (!row) return null;
  const audit = row.audit;
  const score = (key: string) => {
    const v = audit.signalScores?.[key];
    return typeof v === 'number' && v >= 0 && v <= 100 ? v : null;
  };
  // Only the same redacted citations available to quality administrators.
  // Never send raw answers, survey titles, profiles, scores from the model or the model verdict.
  const evidence = Array.isArray(audit.llmEvidence)
    ? audit.llmEvidence
        .filter((e): e is string => typeof e === 'string' && !!e.trim())
        .slice(0, 5)
        .map((e) => maskIdentifiers(e).slice(0, 240))
    : [];
  return {
    id: row.id,
    policy: reviewPolicy,
    evidence,
    check: score('attentionCheck'),
    consistency: score('reverseConsistency'),
    pattern: score('choicePattern'),
  };
}

export async function recordSpot(db: AppDb, user: string, input: z.infer<typeof spotInput>) {
  const dto = spotInput.parse(input);
  const offered = await nextSpot(db, user);
  if (!offered || offered.id !== dto.id || (!offered.evidence.length && dto.label !== 'uncertain'))
    throw new ConflictException('此案件已變更或證據不足，請重新取得');
  const saved = await db.execute(sql`INSERT INTO calibration_spot_checks(response_id,policy,reviewer,label)
    SELECT id,${dto.policy},${user}::uuid,${dto.label} FROM (${candidate(user)}) eligible
    WHERE eligible.id=${dto.id}::uuid ON CONFLICT DO NOTHING RETURNING response_id`);
  if (!saved.rows.length) throw new ConflictException('可抽查的答卷已變更，請重新取得');
  return { recorded: true };
}
