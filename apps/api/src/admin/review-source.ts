import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { cohort } from '../ai/task-policy';
import type { Label, Verdict } from './calibration-cases';

export const validationVersion = cohort + '-independent1';
export const blindVersion = validationVersion + '-blind1';

export async function reviewRows(db: AppDb) {
    // Use only the original immutable decision and the last resolved human label. A pending appeal is undecided.
    return (
      await db.execute<{
        model: string;
        prompt: string;
        second: string | null;
        appeal: boolean;
        pending: boolean;
        spot: Label | null;
        policy: string | null;
        label: Label | null;
        verdict: Verdict;
        count: number;
      }>(sql`
     WITH sources AS (
       SELECT id,quality_breakdown, coalesce(quality_breakdown->'initialAi',quality_breakdown) AS first_ai
       FROM survey_responses WHERE submitted_at>=now()-interval '30 days'
         AND (quality_breakdown ? 'originalVerdict' OR quality_breakdown ? 'initialAi')
     ), reviewed AS (
       SELECT r.first_ai->>'llmModel' AS model,r.first_ai->>'promptVersion' AS prompt,
        r.first_ai->>'originalVerdict' AS verdict, r.first_ai->>'policy' AS policy,
        r.first_ai #>> '{secondReview,outcome}' AS second,
        coalesce(a.status='pending',false) AS pending,c.label AS spot,
        coalesce(a.status IN ('approved','dismissed'),false) AS appeal,
        CASE WHEN a.status='approved' THEN 'valid' WHEN a.status='dismissed' THEN 'invalid'
             WHEN a.status='pending' THEN NULL
             WHEN r.quality_breakdown->>'manuallyApproved'='true' THEN 'valid'
             WHEN r.quality_breakdown->>'manuallyApproved'='false' THEN 'invalid' END AS label
       FROM sources r LEFT JOIN response_appeals a ON a.response_id=r.id
       LEFT JOIN calibration_spot_checks c ON c.response_id::text=r.id::text AND c.policy=r.first_ai->>'policy'
     )
     SELECT model,prompt,label,verdict,second,appeal,policy,pending,spot,count(*)::int AS count FROM reviewed
       WHERE model IS NOT NULL AND verdict IN ('passed','suspicious','rejected') GROUP BY model,prompt,label,verdict,second,appeal,policy,pending,spot`)
    ).rows;
}
