import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { respondentProfiles as profiles, respondentTags, users } from '../db/schema';
import { matchAudience, rewardFloor, type AudienceCriteria } from '../profile/eligibility';

export const limits = { perSurvey: 5000, perOwner: 10000, platform: 50000, candidatesPerSlot: 2 };
type Request = { audienceCriteria: unknown; targetCount: number; rewardPoints: number };

export async function assessGuarantee(
  db: DbExecutor,
  owner: string,
  survey: Request,
  budget: number,
  publishing = false,
) {
  const result = (reason: string, maxTarget: number | null = null) => ({
    allowed: !reason,
    reason,
    maxTarget,
    perSurvey: limits.perSurvey,
    perOwner: limits.perOwner,
    candidatesPerSlot: limits.candidatesPerSlot,
  });
  if (budget > limits.perSurvey)
    return result('超急方案每份問卷的總預算上限為 5,000 問幣，請降低目標或改用其他方案。');
  const criteria = (survey.audienceCriteria ?? {}) as AudienceCriteria;
  if (criteria.near) return result('即時定位無法預估可填人數，請改用行政區或其他方案。');

  // Serialize only binding decisions. Quotes are advisory and never reserve capacity.
  if (publishing) await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-rush-guarantee-v1'))`);
  const {
    rows: [exposure],
  } = await db.execute<{ owner: string; total: string }>(sql`
    SELECT coalesce(sum(amount) FILTER (WHERE user_id=${owner}),0) AS owner, coalesce(sum(amount),0) AS total
    FROM transactions WHERE
      (metadata->>'event'='survey_budget_lock' AND metadata->>'policy'='full-v1'
        AND metadata->>'settled' IS NULL)
      OR (external_provider='rush_guarantee' AND status='success' AND completed_at >= now()-interval '24 hours')`);
  if (Number(exposure.owner) + budget > limits.perOwner)
    return result('帳號的未結算保證與近 24 小時補貼合計將超過 10,000 問幣，請降低目標或稍後再試。');
  if (Number(exposure.total) + budget > limits.platform)
    return result('平台超急保證額度暫滿，請改用其他方案或稍後再試。');

  const floor = rewardFloor(survey.rewardPoints);
  const candidates = await db
    .select({
      ageRange: profiles.ageRange,
      gender: profiles.gender,
      occupation: profiles.occupation,
      education: profiles.education,
      region: profiles.region,
      district: profiles.district,
      industry: profiles.industry,
      reputationScore: profiles.reputationScore,
      tags: criteria.requiredTagIds?.length
        ? sql<
            string[]
          >`ARRAY(SELECT tag_id FROM ${respondentTags} WHERE respondent_profile_id=${profiles.id})`
        : sql<string[]>`ARRAY[]::uuid[]`,
    })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(
      and(
        eq(users.role, 'respondent'),
        eq(users.status, 'active'),
        eq(users.emailVerified, true),
        isNull(users.deletedAt),
        ne(users.id, owner),
        sql`${profiles.reputationScore} >= ${floor} AND (${profiles.suspendedUntil} IS NULL OR ${profiles.suspendedUntil}<=now())
        AND greatest(${users.updatedAt},${profiles.updatedAt}) >= now()-interval '30 days'`,
      ),
    );
  const n = candidates.reduce((n, p) => n + Number(matchAudience(criteria, p, new Set(p.tags))), 0);
  // Disclose a target bound, never respondent identities or exact cohort counts.
  const capacity = Math.floor(n / limits.candidatesPerSlot);
  const maxTarget = Math.min(capacity, Math.floor((limits.perSurvey * survey.targetCount) / budget));
  if (maxTarget < survey.targetCount)
    return result(
      maxTarget
        ? '目前符合條件的受眾不足，請將目標降至 ' + maxTarget + ' 份以內、放寬條件或改用其他方案。'
        : '目前符合條件的受眾不足，請放寬條件或改用其他方案。',
      maxTarget,
    );
  return result('', maxTarget);
}
