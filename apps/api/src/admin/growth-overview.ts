import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { firstDay } from '../growth/experiment';
import { reach } from '../growth/reach';
import { pilotVisible } from '../responses/pilot-access';
import { acceptedResponse } from '../wallet/reward-eligibility';
import { retention } from './retention';

// Owner aggregates. A valid response belongs to at most the most recent
// signed click in its 24h window. Allow one day to use the ticket and one
// more to finish before exposing results. Never send IDs or answer contents.
type Arm = { arm: 'A'|'B'; members: number; seen: number; clicks: number; valid: number };
export async function growthOverview(db: DbExecutor, now = new Date()) {
  try {
    const at = now.toISOString();
    const { totals, since, until } = await retention(db, 8, now);
    const day = (returned: number, eligible: number) =>
      eligible >= 5 ? { returned, eligible } : null;
    const inventory = await db.execute<{views:number;open:number}>(sql`
      WITH exposure AS (
        SELECT survey_id,count(*)::int AS views FROM task_recommendations
        WHERE seen_at >= ${at}::timestamptz - interval '7 days' AND seen_at < ${at}::timestamptz GROUP BY survey_id
      )
      SELECT coalesce(e.views,0) AS views,(s.target_count-s.completed_count)::int AS open
      FROM surveys s LEFT JOIN exposure e ON e.survey_id=s.id
      WHERE s.status='published' AND s.type='standard' AND s.external_url IS NULL
        AND NOT (s.is_brand_survey AND s.coupon_title IS NOT NULL)
        AND s.published_at<=${at}::timestamptz AND (s.expires_at IS NULL OR s.expires_at>${at}::timestamptz)
        AND s.target_count>s.completed_count AND ${pilotVisible(null, sql`s.id`)}`);
    const { rows } = await db.execute<Arm>(sql`
      WITH cutoff AS (
        SELECT (${at}::timestamptz AT TIME ZONE 'Asia/Taipei')::date AS today
      ), ranked AS (
        SELECT t.member_id,t.survey_id,t.clicked_at,t.day,
          CASE WHEN right(t.member_id::text,1) IN ('1','3','5','7','9','b','d','f') THEN 'B' ELSE 'A' END AS arm,
          lead(t.clicked_at) OVER(PARTITION BY t.member_id,t.survey_id ORDER BY t.clicked_at,t.day) AS next_click
        FROM task_recommendations t JOIN users u ON u.id=t.member_id JOIN surveys s ON s.id=t.survey_id,cutoff
        WHERE t.seen_at IS NOT NULL AND t.seen_at<${at}::timestamptz
          AND t.day>=greatest(${firstDay}::date,today-30)
          AND u.role='respondent' AND u.deleted_at IS NULL AND u.email NOT LIKE '%@guest.quanwen.local'
          AND s.type='standard' AND s.external_url IS NULL AND s.surveyor_id<>u.id AND ${pilotVisible(null, sql`s.id`)}
      ), cards AS (
        SELECT arm,member_id,clicked_at,EXISTS(
          SELECT 1 FROM survey_responses
          WHERE respondent_id=r.member_id AND survey_id=r.survey_id AND ${acceptedResponse}
            AND submitted_at BETWEEN r.clicked_at AND r.clicked_at+interval '24 hours'
            AND (r.next_click IS NULL OR submitted_at<r.next_click)
        ) AS valid FROM ranked r,cutoff WHERE r.day<=today-3
      )
      SELECT arm,count(DISTINCT member_id)::int AS members,count(*)::int AS seen,
        count(clicked_at)::int AS clicks,count(*) FILTER (WHERE valid)::int AS valid
      FROM cards GROUP BY arm HAVING count(DISTINCT member_id)>=5 ORDER BY arm`);
    return {
      since, until, firstDay,
      retention: [day(totals.d1, totals.n1),day(totals.d7, totals.n7),day(totals.d30, totals.n30)],
      distribution: reach(inventory.rows),
      arms: rows.length === 2 ? rows : [],
    };
  } catch {
    return null;
  }
}
