import { taskFit } from './fit';
import { allocate } from './allocation';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { rewardFloor, type AudienceCriteria } from '../profile/eligibility';
import { pilotEnabled, pilotVisible } from '../responses/pilot-access';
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
  viewed?: string[];
};

// Only score tasks that the existing eligibility query has already admitted.
export function rankEligible<T extends Candidate>(tasks: T[], signals: Signals) {
  const now = Date.now();
  const tags = new Set(signals.tags);
  // Bounded, deterministic weights. Fresh accepted work outweighs curiosity.
  const history = new Map<string, number>();
  signals.recent.forEach((category, i) => {
    history.set(category, (history.get(category) ?? 0) + (i < 5 ? 4 : i < 15 ? 2 : 1));
  });
  const views = new Map<string, number>();
  for (const category of signals.viewed ?? []) views.set(category, (views.get(category) ?? 0) + 1);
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
      const completed = history.get(task.category ?? '') ?? 0;
      const viewed = views.get(task.category ?? '') ?? 0;
      if (completed) {
        score += 12 + Math.min(completed, 12);
        reasons.push('常填的類別');
      }
      if (viewed) {
        score += Math.min(8, viewed * 3);
        if (!completed) reasons.push('與近期瀏覽的問卷同類');
      }
      const fit = taskFit(task, now);
      return { ...task, recommendation: { score: score + fit.bonus, reasons: reasons.concat(fit.reasons) } };
    })
    .sort(
      (a, b) =>
        b.recommendation.score - a.recommendation.score ||
        (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0) ||
        a.id.localeCompare(b.id),
    );
}

export async function recommend<T extends Candidate>(db: AppDb, user: string, candidates: T[] | Promise<T[]>) {
  // Only use recent unsubmitted opens. One row per member and survey.
  // Never inspect answer text, draft contents or a user's browsing elsewhere.
  const viewed = pilotEnabled() ? sql`ARRAY(
    SELECT s.category::text FROM task_journeys j JOIN surveys s ON s.id=j.survey_id
    WHERE j.member_id=p.user_id AND j.last_seen >= now()-interval '14 days'
      AND s.category IS NOT NULL AND s.type='standard' AND s.external_url IS NULL
      AND s.surveyor_id<>p.user_id AND ${pilotVisible(null, sql`s.id`)}
      AND NOT EXISTS (SELECT FROM survey_responses r WHERE r.survey_id=s.id AND r.respondent_id=p.user_id)
    ORDER BY j.last_seen DESC, j.survey_id LIMIT 20
  )` : sql`ARRAY[]::text[]`;
  // Personal signals and candidate eligibility are independent reads.
  const totals = pilotEnabled() ? db.execute<{id:string;hits:number}>(sql`
    SELECT survey_id AS id, count(*)::int AS hits FROM task_recommendations
    WHERE seen_at >= now()-interval '7 days' GROUP BY survey_id`).catch(() => ({rows:[]}))
    : Promise.resolve({rows:[]});
  const [tasks, counts, { rows: [signals] }] = await Promise.all([candidates, totals, db.execute<Signals>(sql`SELECT p.region,p.district,p.reputation_score AS reputation,
    ${viewed} AS viewed,
    ARRAY(SELECT tag_id::text FROM respondent_tags WHERE respondent_profile_id=p.id) AS tags,
    ARRAY(SELECT s.category::text FROM survey_responses JOIN surveys s ON s.id=survey_responses.survey_id
      WHERE respondent_id=p.user_id AND s.category IS NOT NULL AND ${acceptedResponse}
      ORDER BY submitted_at DESC, s.id LIMIT 30) AS recent
    FROM respondent_profiles p WHERE p.user_id=${user}`)]);
  const sorted = rankEligible(
    tasks,
    signals ?? { tags: [], region: null, district: null, reputation: 60, recent: [] },
  );
  if (!pilotEnabled()) return sorted;
  const picks = allocate(sorted,user,new Set([...(signals?.recent ?? []),...(signals?.viewed ?? [])]),
    new Map(counts.rows.map(r=>[r.id,r.hits])));
  return sorted.map(t=>({...t, recommendation:{...t.recommendation,pick:picks.get(t.id)}}));
}
