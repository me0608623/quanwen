import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { acceptedResponse } from '../wallet/reward-eligibility';

// Aggregate each source independently. A survey with several charges and coupons
// must not multiply its payout by joining the individual rows together.
export async function pilotReport(db: DbExecutor, owner?: string) {
  const result = await db.execute<{
    id: string;
    state: string;
    survey: { id: string; tracked: boolean } | null;
    valid: number;
    history: unknown[];
  }>(sql`
    SELECT p.id,e.name,e.id AS "enterpriseId",
      CASE WHEN e.status<>'approved' THEN 'revoked'
        WHEN p.state='invited' AND p.expires_at<=now() THEN 'expired' ELSE p.state END AS state,
      p.invited_at AS "invitedAt",p.expires_at AS "expiresAt",p.accepted_at AS "acceptedAt",
      p.changed_at AS "changedAt",
      CASE WHEN s.id IS NOT NULL THEN json_build_object(
        'id',s.id,'title',s.title,'status',s.status,'target',s.target_count,
        'publishedAt',s.published_at,'expiresAt',s.expires_at,'couponUntil',s.coupon_expires_at,
        'coupon',s.coupon_title,'reward',s.reward_points,'tier',s.deadline_tier,
        'brand',s.is_brand_survey AND s.reward_mode='fixed' AND s.type='standard' AND s.external_url IS NULL,
        'quick',coalesce(s.updated_at=p.template_version AND s.status='draft' AND NOT s.ai_review_enabled AND s.scheduled_publish_at IS NULL,false),
        'questions',(SELECT count(*) FROM survey_questions q WHERE q.survey_id=s.id),
        'restricted',EXISTS(SELECT FROM jsonb_each(CASE WHEN jsonb_typeof(s.audience_criteria)='object'
          THEN s.audience_criteria ELSE '{}'::jsonb END) item
          WHERE CASE WHEN jsonb_typeof(item.value)='array' THEN jsonb_array_length(item.value)>0
          WHEN item.key='minReputationScore' AND jsonb_typeof(item.value)='number' THEN item.value::numeric>0
          ELSE item.key='near' AND jsonb_typeof(item.value)='object' END),
        'tracked',m.survey_id IS NOT NULL
      ) END AS survey,
      a.valid,a.pending,c.issued,c.redeemed,c.visitors,c.fresh,
      pay.gross,pay.reimbursed,pay.paid,
      (SELECT coalesce(sum(spent),0)::int FROM promotions WHERE survey_id=m.survey_id AND enterprise_id=e.id) AS points,
      coalesce(i.history,'[]'::json) AS history
    FROM merchant_pilots p JOIN promotion_enterprises e ON p.enterprise_id=e.id
    LEFT JOIN surveys s ON s.id=p.survey_id AND s.surveyor_id=e.owner_id
    LEFT JOIN merchant_campaigns m ON m.enterprise_id=e.id AND m.survey_id=s.id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE ${acceptedResponse})::int AS valid,
        count(*) FILTER (WHERE status='pending_review'
          OR (status='submitted' AND NOT coalesce(${acceptedResponse},false)))::int AS pending
      FROM survey_responses WHERE survey_id=m.survey_id
    ) a ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS issued,count(r.coupon_id)::int AS redeemed,
        count(DISTINCT c.user_id) FILTER (WHERE r.coupon_id IS NOT NULL)::int AS visitors,
        count(*) FILTER (WHERE r.visit='new')::int AS fresh
      FROM user_coupons c LEFT JOIN coupon_redemptions r ON r.coupon_id=c.id AND r.enterprise_id=e.id
      WHERE c.survey_id=m.survey_id AND c.code ~ '^QW-[A-F0-9]{20}$'
    ) c ON true
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(amount) FILTER (WHERE type='reward_out' AND related_response_id IS NOT NULL),0)::int AS gross,
        count(*) FILTER (WHERE type='reward_out' AND related_response_id IS NOT NULL)::int AS paid,
        coalesce(sum(amount) FILTER (WHERE type='refund' AND external_provider='rush_guarantee'),0)::int AS reimbursed
      FROM transactions WHERE user_id=e.owner_id AND related_survey_id=m.survey_id AND status='success'
    ) pay ON true
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('revision',revision,'choice',choice,'reason',reason,
        'followOn',follow_on,'submittedAt',submitted_at,'contactedAt',contacted_at)
        ORDER BY revision DESC) AS history FROM pilot_intents WHERE pilot_id=p.id
    ) i ON true
    WHERE ${owner ? sql`e.owner_id=${owner} AND e.status='approved'` : sql`true`}
    ORDER BY p.invited_at DESC,p.id DESC ${owner ? sql`LIMIT 1` : sql``}
  `);
  return result.rows;
}
