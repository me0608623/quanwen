import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { acceptedResponse } from '../wallet/reward-eligibility';

type Visits = { redeemed: number; visitors: number; fresh: number; known: number };
type Campaign = {
  id: string;
  title: string;
  trial: boolean;
  published: string;
  target: number;
  valid: number;
  pending: number;
  issued: number;
  gross: number;
  reimbursed: number;
  points: number;
} & Visits;
export type BusinessReport = {
  name: string;
  asOf: string;
  campaigns: Campaign[];
  visitors: number;
  stores: ({ store: string } & Visits)[];
};

function scope(owner: string) {
  return sql`SELECT s.id,s.title,e.name,e.id AS enterprise,s.target_count AS target,s.published_at AS published,
      EXISTS (SELECT FROM merchant_pilots p WHERE p.survey_id=s.id) AS trial
    FROM merchant_campaigns m
    JOIN promotion_enterprises e ON m.enterprise_id=e.id
    JOIN surveys s ON m.survey_id=s.id AND s.surveyor_id=e.owner_id
    WHERE e.owner_id=${owner} AND e.status='approved' AND s.published_at IS NOT NULL`;
}
export async function reportOptions(db: DbExecutor, owner: string) {
  return (
    await db.execute(sql`SELECT id,title,trial,published FROM (${scope(owner)}) c ORDER BY published DESC,id`)
  ).rows;
}

// Recheck ownership and approval in the same snapshot as the aggregates. Trial
// campaigns are only available by explicit selection, never in the portfolio.
export async function businessReport(db: DbExecutor, owner: string, survey: string) {
  const { rows } = await db.execute<{ report: BusinessReport }>(sql`
    WITH selected AS (SELECT * FROM (${scope(owner)}) c WHERE ${survey === 'all' ? sql`NOT trial` : sql`id=${survey}`}),
    tickets AS (
      SELECT c.user_id,c.survey_id,r.store,r.visit,r.redeemed_at
      FROM selected s JOIN user_coupons c ON c.survey_id=s.id
      LEFT JOIN coupon_redemptions r ON r.coupon_id=c.id AND r.enterprise_id=s.enterprise
      WHERE c.code ~ '^QW-[A-F0-9]{20}$'
    ), visits AS (
      SELECT survey_id,store,grouping(store) AS by_survey,
        count(*) issued,count(redeemed_at) redeemed,
        count(DISTINCT user_id) FILTER (WHERE redeemed_at IS NOT NULL) visitors,
        count(*) FILTER (WHERE visit='new') fresh,count(*) FILTER (WHERE visit IN ('new','returning')) known
      FROM tickets GROUP BY GROUPING SETS ((survey_id),(store))
    ), charges AS (
      SELECT related_survey_id AS id,coalesce(sum(amount) FILTER (WHERE type='reward_out' AND related_response_id IS NOT NULL),0) gross,
        coalesce(sum(amount) FILTER (WHERE type='refund' AND external_provider='rush_guarantee'),0) reimbursed
      FROM transactions JOIN selected s ON related_survey_id=s.id
      WHERE user_id=${owner} AND status='success' GROUP BY related_survey_id
    ), answers AS (
      SELECT survey_id,count(*) FILTER (WHERE ${acceptedResponse}) as valid,
        count(*) FILTER (WHERE status='pending_review' OR
          (status='submitted' AND NOT coalesce(${acceptedResponse},false))) AS pending
      FROM survey_responses JOIN selected s ON survey_id=s.id GROUP BY survey_id
    ), details AS (
      SELECT s.id,s.title,s.trial,s.target,s.published,coalesce(a.valid,0) AS valid,coalesce(a.pending,0) AS pending,
        coalesce(v.issued,0) AS issued,coalesce(v.redeemed,0) AS redeemed,coalesce(v.visitors,0) AS visitors,
        coalesce(v.fresh,0) AS fresh,coalesce(v.known,0) AS known,coalesce(c.gross,0) AS gross,coalesce(c.reimbursed,0) AS reimbursed,
        (SELECT coalesce(sum(spent),0) FROM promotions WHERE survey_id=s.id AND enterprise_id=s.enterprise) AS points
      FROM selected s LEFT JOIN answers a ON a.survey_id=s.id LEFT JOIN charges c ON c.id=s.id
      LEFT JOIN visits v ON v.survey_id=s.id AND v.by_survey=1
    )
    SELECT json_build_object('name',s.name,'asOf',now(),
      'campaigns',(SELECT json_agg(d ORDER BY published DESC,id) FROM details d),
      'visitors',(SELECT count(DISTINCT user_id) FROM tickets WHERE redeemed_at IS NOT NULL),
      'stores',coalesce((SELECT json_agg(json_build_object('store',store,'redeemed',redeemed,
          'visitors',visitors,'fresh',fresh,'known',known) ORDER BY redeemed DESC,store)
          FROM visits WHERE by_survey=0 AND store IS NOT NULL),'[]'::json)
    ) AS report FROM selected s LIMIT 1`);
  if (!rows.length) throw new NotFoundException('查無可匯出的企業活動');
  return rows[0].report;
}
