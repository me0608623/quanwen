import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { acceptedResponse } from '../wallet/reward-eligibility';
import { pilotVisible } from '../responses/pilot-access';

type Bucket = {
  start: string;
  end: string;
  members: number;
  d1: number;
  n1: number;
  d7: number;
  n7: number;
  d30: number;
  n30: number;
  week: number;
};
type Retention = { since: string; until: string; active: number; buckets: Bucket[] };

// Build firsts across the complete history. Filtering activity at the start
// of the dashboard window would turn every returning user into a new one.
export async function retention(db: DbExecutor, weeks: number, now = new Date()) {
  const { rows } = await db.execute<{ data: Retention }>(sql`WITH dates AS (
    SELECT (${now.toISOString()}::timestamptz AT TIME ZONE 'Asia/Taipei')::date AS today
  ), span AS (
    SELECT today-${weeks * 7}::int AS since,today-1 AS until FROM dates
  ), days AS (
    SELECT DISTINCT respondent_id AS member,(submitted_at AT TIME ZONE 'Asia/Taipei')::date AS day
    FROM survey_responses JOIN surveys s ON s.id=survey_id JOIN users u ON u.id=respondent_id,dates
    WHERE ${acceptedResponse} AND submitted_at < (today::timestamp AT TIME ZONE 'Asia/Taipei')
      AND u.role='respondent' AND u.deleted_at IS NULL AND u.email NOT LIKE '%@guest.quanwen.local'
      AND s.surveyor_id<>respondent_id AND s.external_url IS NULL AND ${pilotVisible(null, sql`s.id`)}
  ), history AS (
    SELECT day,member,min(day) OVER (PARTITION BY member) AS first_day FROM days
  ), members AS (
    SELECT member,first_day,bool_or(day-first_day=1) AS d1,bool_or(day-first_day=7) AS d7,
      bool_or(day-first_day=30) AS d30,bool_or(day-first_day BETWEEN 1 AND 7) AS first_week
    FROM history,span WHERE day>=since GROUP BY member,first_day
  ), buckets AS (
    SELECT (since+i*7)::text AS start,(since+i*7+6)::text AS end,count(member) AS members,
      count(*) FILTER (WHERE until-first_day>=1) AS n1,count(*) FILTER (WHERE d1) AS d1,
      count(*) FILTER (WHERE until-first_day>=7) AS n7,count(*) FILTER (WHERE d7) AS d7,
      count(*) FILTER (WHERE until-first_day>=30) AS n30,count(*) FILTER (WHERE d30) AS d30,
      count(*) FILTER (WHERE until-first_day>=7 AND first_week) AS week
    FROM span CROSS JOIN generate_series(0,${weeks - 1}::int) i
    LEFT JOIN members ON first_day BETWEEN since+i*7 AND since+i*7+6 GROUP BY since,i
  )
  SELECT json_build_object('since',since,'until',until,'active',(SELECT count(*) FROM members),
    'buckets',(SELECT json_agg(b ORDER BY b.start DESC) FROM buckets b)) AS data FROM span`);
  const data = rows[0].data;
  const sum = (key: Exclude<keyof Bucket, 'start' | 'end'>) => data.buckets.reduce((s, b) => s + b[key], 0);
  return {
    ...data,
    returning: data.active - sum('members'),
    totals: {
      members: sum('members'),
      d1: sum('d1'),
      n1: sum('n1'),
      d7: sum('d7'),
      n7: sum('n7'),
      d30: sum('d30'),
      n30: sum('n30'),
      week: sum('week'),
    },
  };
}
