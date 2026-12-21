import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { pilotEnabled, pilotVisible } from '../responses/pilot-access';
import { acceptedResponse } from '../wallet/reward-eligibility';

export async function recommendationReport(db:DbExecutor, days:number) {
  if (!pilotEnabled()) throw new NotFoundException();
  const result = await db.execute(sql`WITH limits AS (
      SELECT (now() AT TIME ZONE 'Asia/Taipei')::date-(${days}::int-1) AS since
    ), attributed AS (
      SELECT t.*,lead(clicked_at) OVER (PARTITION BY member_id,survey_id ORDER BY clicked_at,day)
        AS next_click FROM task_recommendations t,limits WHERE day>=limits.since
    ), cards AS (
      SELECT t.source,t.seen_at IS NOT NULL AS seen,t.clicked_at IS NOT NULL AS clicked,
        t.low,t.fresh,valid.received,valid.accepted,valid.rejected,
        valid.received OR (t.started_at IS NOT NULL AND (t.next_click IS NULL OR t.started_at<t.next_click)) AS started
      FROM attributed t JOIN users u ON u.id=t.member_id JOIN surveys s ON s.id=t.survey_id
      LEFT JOIN survey_responses ON survey_responses.respondent_id=t.member_id
        AND survey_responses.survey_id=t.survey_id AND survey_responses.status<>'in_progress'
        AND survey_responses.submitted_at BETWEEN t.clicked_at AND t.clicked_at+interval '24 hours'
        AND (t.next_click IS NULL OR survey_responses.submitted_at<t.next_click)
      CROSS JOIN LATERAL (SELECT survey_responses.id IS NOT NULL AS received,
        coalesce(${acceptedResponse},false) AS accepted,survey_responses.status='rejected' AS rejected) valid
      WHERE u.role='respondent' AND u.deleted_at IS NULL AND s.surveyor_id<>u.id
        AND s.type='standard' AND s.external_url IS NULL AND ${pilotVisible(null,sql`s.id`)}
    ), stats AS (
      SELECT coalesce(source,'total') AS source,count(*)::int AS placed,
        count(*) FILTER (WHERE seen)::int AS seen,count(*) FILTER (WHERE clicked)::int AS clicked,
        count(*) FILTER (WHERE started)::int AS started,count(*) FILTER (WHERE received)::int AS sent,
        count(*) FILTER (WHERE accepted)::int AS valid,count(*) FILTER (WHERE rejected)::int AS rejected,
        count(*) FILTER (WHERE seen AND low)::int AS low,count(*) FILTER (WHERE seen AND fresh)::int AS fresh
      FROM cards GROUP BY GROUPING SETS ((source),())
    ), completed AS (
      SELECT s.id,s.published_at,s.target_count,survey_responses.submitted_at,
        row_number() OVER(PARTITION BY s.id ORDER BY survey_responses.submitted_at,survey_responses.id) AS n
      FROM surveys s JOIN survey_responses ON survey_responses.survey_id=s.id
      WHERE s.completed_count>=s.target_count AND s.target_count>0 AND s.type='standard' AND s.external_url IS NULL
        AND s.published_at<=survey_responses.submitted_at AND ${acceptedResponse}
        AND ${pilotVisible(null,sql`s.id`)}
    ) SELECT (SELECT json_agg(stats) FROM stats) AS groups, count(*)::int AS filled,
      round(avg(extract(epoch FROM (submitted_at-published_at))/3600),1)::float AS hours
      FROM completed CROSS JOIN limits WHERE n=target_count
        AND submitted_at >= (since::timestamp AT TIME ZONE 'Asia/Taipei')`);
  return result.rows[0];
}
