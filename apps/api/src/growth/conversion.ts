import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { acceptedResponse } from '../wallet/reward-eligibility';
import { pilotEnabled, pilotVisible } from '../responses/pilot-access';
import { privateField } from '../responses/redact-export-answer';
import { Pauses } from './pauses';

export const pauses = new Pauses();

// Each member contributes at most once per survey. Require a matching click
// within the attribution window, including for a submission with no autosave.
export async function conversion(db: DbExecutor, id: string, owner: string) {
  if (!pilotEnabled()) throw new NotFoundException();
  const access = await db.execute(sql`SELECT 1 FROM surveys s WHERE s.id=${id}
    AND s.surveyor_id=${owner} AND s.type='standard' AND s.external_url IS NULL
    AND ${pilotVisible(null, sql`s.id`)}`);
  if (!access.rows.length) throw new NotFoundException();
  const [totals, drafts, questions] = await Promise.all([
    db.execute<{ seen: number; clicked: number; started: number; sent: number; valid: number }>(sql`
      WITH people AS (
        SELECT t.member_id, bool_or(t.clicked_at IS NOT NULL) AS clicked,
          bool_or(t.started_at BETWEEN t.clicked_at AND t.clicked_at+interval '24 hours') AS started,
          bool_or(survey_responses.id IS NOT NULL) AS sent,
          bool_or(coalesce(${acceptedResponse},false)) AS valid
        FROM task_recommendations t JOIN users u ON t.member_id=u.id
        LEFT JOIN survey_responses ON survey_responses.respondent_id=t.member_id
          AND survey_responses.survey_id=t.survey_id AND survey_responses.status<>'in_progress'
          AND survey_responses.submitted_at BETWEEN t.clicked_at AND t.clicked_at+interval '24 hours'
        WHERE t.survey_id=${id} AND t.seen_at >= now()-interval '30 days'
          AND t.seen_at <= now() AND u.role='respondent' AND u.deleted_at IS NULL
          AND u.id<>${owner} AND u.email NOT LIKE '%@guest.quanwen.local'
        GROUP BY t.member_id
      ) SELECT count(*)::int AS seen, count(*) FILTER (WHERE clicked)::int AS clicked,
        count(*) FILTER (WHERE started OR sent)::int AS started, count(*) FILTER (WHERE sent)::int AS sent,
        count(*) FILTER (WHERE valid)::int AS valid FROM people`),
    // Only active, unchanged revisions. No draft content ever read or decrypted.
    db.execute<{ owner_hash: string; revision: string }>(sql`
      SELECT owner_hash,revision FROM fill_drafts WHERE survey_id=${id} AND payload IS NOT NULL
      AND updated_at BETWEEN now()-interval '2 hours' AND now()-interval '15 minutes'
      AND expires_at>now() ORDER BY updated_at DESC LIMIT 20000`),
    db.execute<{
      id: string;
      title: string;
      type: string;
      config: { isAttentionCheck?: boolean; omitFromDraft?: boolean } | null;
    }>(sql`
      SELECT id,title,type,config FROM survey_questions WHERE survey_id=${id} ORDER BY sort_order`),
  ]);
  const allowed = questions.rows
    .filter((q) => !privateField(q) && !q.config?.isAttentionCheck && !q.config?.omitFromDraft)
    .map((q) => q.id);
  const row = totals.rows[0];
  return {
    funnel: row.seen >= 10 ? row : null,
    paused: pauses.top(
      drafts.rows.map((d) => [id, d.owner_hash, d.revision].join(':')),
      allowed,
    ),
  };
}
