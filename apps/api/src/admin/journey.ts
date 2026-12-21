import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { pilotEnabled, pilotVisible } from '../responses/pilot-access';
import { acceptedResponse } from '../wallet/reward-eligibility';

// Completion and review come only from persisted receipts, including appeals.
// The visit cohort includes only seventh days that have fully elapsed.
export async function journeyReport(db: DbExecutor, days: number, now = new Date()) {
  if (!pilotEnabled()) throw new NotFoundException();
  const { rows } = await db.execute(sql`WITH clock AS (
      SELECT ${now.toISOString()}::timestamptz AS until,
        (${now.toISOString()}::timestamptz AT TIME ZONE 'Asia/Taipei')::date AS today
    ), span AS (
      SELECT *, today-(${days}::int-1) AS since FROM clock
    ), activity AS (
      SELECT j.stage, survey_responses.id IS NOT NULL AS sent, coalesce(${acceptedResponse},false) AS valid,
        survey_responses.status='rejected' AS rejected,
        j.last_seen <= until-interval '24 hours' AS idle
      FROM span CROSS JOIN task_journeys j JOIN users u ON u.id=j.member_id JOIN surveys s ON s.id=j.survey_id
      LEFT JOIN survey_responses ON survey_responses.respondent_id=j.member_id AND survey_responses.survey_id=j.survey_id
        AND survey_responses.status<>'in_progress' AND survey_responses.submitted_at BETWEEN j.opened_at AND until
      WHERE j.opened_at BETWEEN (since::timestamp AT TIME ZONE 'Asia/Taipei') AND until
        AND u.role='respondent' AND u.deleted_at IS NULL AND s.type='standard' AND s.external_url IS NULL
        AND s.surveyor_id<>j.member_id AND ${pilotVisible(null,sql`s.id`)}
    ), stats AS (
      SELECT count(*)::int opened, count(*) FILTER (WHERE sent)::int submitted,
        count(*) FILTER (WHERE valid)::int valid, count(*) FILTER (WHERE rejected)::int rejected,
        count(*) FILTER (WHERE NOT sent AND NOT idle)::int ongoing,
        count(*) FILTER (WHERE NOT sent AND idle AND stage=0)::int untouched,
        count(*) FILTER (WHERE NOT sent AND idle AND stage=1)::int early,
        count(*) FILTER (WHERE NOT sent AND idle AND stage=2)::int halfway,
        count(*) FILTER (WHERE NOT sent AND idle AND stage=3)::int filled
      FROM activity
    ), d7 AS (
      SELECT count(*)::int eligible, count(*) FILTER (WHERE returned)::int AS "returning"
      FROM task_visitors JOIN users u ON u.id=member_id CROSS JOIN span
      WHERE u.role='respondent' AND u.deleted_at IS NULL AND first_day+7 BETWEEN since-1 AND today-1
    ) SELECT stats.*,d7.*,since::text, today::text,(since-1)::text AS "d7From",(today-1)::text AS "d7To"
      FROM stats,d7,span`);
  return rows[0];
}
