import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { rewardFloor, type AudienceCriteria } from '../profile/eligibility';
import { acceptedResponse } from '../wallet/reward-eligibility';

type Candidate = {
  id: string;
  category: string | null;
  audienceCriteria: unknown;
  rewardPoints: number;
  externalUrl: string | null;
  publishedAt: Date | null;
};
type Signals = {
  tags: string[];
  region: string | null;
  district: string | null;
  reputation: number;
  recent: string[];
};

// Only score tasks that the existing eligibility query has already admitted.
export function rankEligible<T extends Candidate>(tasks: T[], signals: Signals) {
  const tags = new Set(signals.tags);
  return tasks
    .map((task) => {
      const criteria = (task.audienceCriteria ?? {}) as AudienceCriteria;
      const reasons: string[] = [];
      let score = 0;
      if (criteria.requiredTagIds?.some((t) => tags.has(t))) {
        score += 40;
        reasons.push('符合興趣標籤');
      }
      if (
        criteria.near ||
        (signals.region &&
          (criteria.region?.includes(signals.region) ||
            criteria.districts?.includes(signals.region + '/' + signals.district)))
      ) {
        score += criteria.near || criteria.districts?.length ? 28 : 20;
        reasons.push(criteria.near ? '在你附近' : '符合所在地區');
      }
      const min = Math.max(
        criteria.minReputationScore ?? 0,
        task.externalUrl ? 0 : rewardFloor(task.rewardPoints),
      );
      if (min >= 70 && signals.reputation >= min) {
        score += min >= 90 ? 16 : 10;
        reasons.push('信譽達標');
      }
      const count = task.category ? signals.recent.filter((c) => c === task.category).length : 0;
      if (count) {
        score += 12 + Math.min(count, 6) * 2;
        reasons.push('常填的類別');
      }
      return { ...task, recommendation: { score, reasons } };
    })
    .sort(
      (a, b) =>
        b.recommendation.score - a.recommendation.score ||
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) ||
        a.id.localeCompare(b.id),
    );
}

export async function recommend<T extends Candidate>(db: AppDb, user: string, tasks: T[]) {
  if (!tasks.length) return [];
  const {
    rows: [signals],
  } = await db.execute<Signals>(sql`SELECT p.region,p.district,p.reputation_score AS reputation,
    ARRAY(SELECT tag_id::text FROM respondent_tags WHERE respondent_profile_id=p.id) AS tags,
    ARRAY(SELECT s.category::text FROM survey_responses JOIN surveys s ON s.id=survey_responses.survey_id
      WHERE respondent_id=p.user_id AND s.category IS NOT NULL AND ${acceptedResponse}
      ORDER BY submitted_at DESC LIMIT 30) AS recent
    FROM respondent_profiles p WHERE p.user_id=${user}`);
  return rankEligible(
    tasks,
    signals ?? { tags: [], region: null, district: null, reputation: 60, recent: [] },
  );
}
