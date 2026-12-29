import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { canReceive } from '../responses/quota';
import { rewardFloor } from '../profile/eligibility';

export async function progress(db: AppDb, uid: string, creator: boolean) {
  const drafts = creator
    ? sql`SELECT count(*)::int FROM surveys WHERE surveyor_id=${uid} AND status='draft'`
    : sql`SELECT count(*)::int FROM fill_drafts f JOIN surveys ON surveys.id=f.survey_id WHERE f.owner_hash=${createHash('sha256').update(uid).digest('hex')}
  AND f.payload IS NOT NULL AND f.expires_at>now() AND ${canReceive} AND surveys.external_url IS NULL`;
  const totals = (
    await db.execute<{ score: number }>(sql`SELECT
  (${drafts}) AS drafts,
  (SELECT count(*)::int FROM surveys WHERE surveyor_id=${uid} AND ${canReceive}) AS published,
  (SELECT count(*)::int FROM member_marks m JOIN surveys ON surveys.id=m.survey_id WHERE m.user_id=${uid} AND m.mark='saved'
  AND ${canReceive} AND NOT EXISTS(SELECT 1 FROM survey_responses r WHERE r.survey_id=m.survey_id AND r.respondent_id=${uid} AND r.status<>'in_progress')) AS saved,
  coalesce((SELECT reputation_score FROM respondent_profiles WHERE user_id=${uid}),0) AS score,
  count(*)::int AS submitted,count(*) FILTER(WHERE status IN ('rewarded','submitted'))::int AS approved,
  count(*) FILTER(WHERE status='pending_review' OR EXISTS(SELECT 1 FROM response_appeals a WHERE a.response_id=r.id AND a.status='pending'))::int AS pending
  FROM survey_responses r WHERE respondent_id=${uid} AND status<>'in_progress'`)
  ).rows[0]!;
  const thresholds = [50, 100, 200].map((amount) => ({
    amount,
    score: rewardFloor(amount),
  }));
  if (!creator) return { ...totals, creator, thresholds, projects: [] };
  const projects = (
    await db.execute(sql`SELECT s.id,s.title,s.status,s.completed_count AS completed,s.target_count AS target,
  least(s.expires_at,s.auto_close_at) AS deadline,s.coupon_title AS coupon,s.coupon_expires_at AS expires,
  count(c.id)::int AS issued,count(c.id) FILTER(WHERE c.status='used')::int AS used,
  count(c.id) FILTER(WHERE c.status='expired' OR (c.status='active' AND c.expires_at<=now()))::int AS expired
  FROM (SELECT * FROM surveys WHERE surveyor_id=${uid} AND type='standard' AND status IN ('draft','published','paused','closed')
  ORDER BY (status='published') DESC,updated_at DESC,id LIMIT 6) s LEFT JOIN user_coupons c ON c.survey_id=s.id
  GROUP BY s.id,s.title,s.status,s.completed_count,s.target_count,s.expires_at,s.auto_close_at,s.coupon_title,s.coupon_expires_at,s.updated_at
  ORDER BY (s.status='published') DESC,s.updated_at DESC,s.id`)
  ).rows;
  return { ...totals, creator, thresholds, projects };
}

import { AudienceCriteriaSchema } from '../surveys/dto/create-survey.dto';
import { activeMember } from './member-security';

export async function reach(db: AppDb, uid: string, input: unknown, reward: unknown) {
  const result = AudienceCriteriaSchema.strict().safeParse(input);
  if (
    !result.success ||
    typeof reward !== 'number' ||
    !Number.isInteger(reward) ||
    reward < 0 ||
    reward > 1000
  )
    return null;
  const q = result.data;
  if (q.near) return '需即時定位，無法預估';
  const filters = [sql`p.reputation_score>=${Math.max(q.minReputationScore ?? 0, rewardFloor(reward))}`];
  const fields = {
    region: sql`p.region`,
    districts: sql`(p.region||'/'||p.district)`,
    ageRange: sql`p.age_range`,
    gender: sql`p.gender`,
    education: sql`p.education`,
    occupation: sql`p.occupation`,
    industry: sql`p.industry`,
  };
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const list = q[key];
    if (list?.length)
      filters.push(
        sql`${fields[key]}::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(list)}::jsonb))`,
      );
  }
  if (q.requiredTagIds?.length) {
    const tags = [...new Set(q.requiredTagIds)];
    filters.push(sql`(SELECT count(*) FROM respondent_tags WHERE respondent_profile_id=p.id AND tag_id::text IN
 (SELECT jsonb_array_elements_text(${JSON.stringify(tags)}::jsonb)))>=${q.tagMatchMode === 'all' ? tags.length : 1}`);
  }
  const n = (
    await db.execute<{
      n: number;
    }>(sql`SELECT count(*)::int AS n FROM respondent_profiles p WHERE p.user_id IN
 (SELECT id FROM users WHERE ${activeMember} AND email_verified AND id<>${uid}) AND (p.suspended_until IS NULL OR p.suspended_until<=now()) AND ${sql.join(filters, sql` AND `)}`)
  ).rows[0]!.n;
  return n < 10
    ? '樣本不足，暫不顯示'
    : n < 50
      ? '10–49 人'
      : n < 100
        ? '50–99 人'
        : n < 500
          ? '100–499 人'
          : '500 人以上';
}
