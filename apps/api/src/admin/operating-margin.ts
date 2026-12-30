import { sql } from 'drizzle-orm';

// One row per successful transaction, even when split across several journals.
// Deposits and returns of unused escrow change liabilities, not operating income.
export const operatingMargin = sql`(
 WITH ledger AS (
  SELECT t.id,t.type,t.amount,t.external_provider,
    CASE WHEN t.external_provider='growth_referral' THEN 'referral'
         WHEN t.external_provider IN ('pool_prize','pool_refund','pool_lock') THEN 'pool'
         WHEN t.external_provider='rush_guarantee' OR s.deadline_tier='critical' THEN 'rush'
         WHEN s.id IS NOT NULL THEN 'survey' ELSE 'other' END AS model,
    coalesce(sum(j.credit_amount-j.debit_amount) FILTER (WHERE j.account_name='platform_revenue'),0) fees,
    coalesce(sum(j.credit_amount-j.debit_amount) FILTER (WHERE j.account_name='points_ad_revenue'),0) ads,
    coalesce(sum(j.credit_amount-j.debit_amount) FILTER (WHERE j.account_name='points_subscription_revenue'),0) memberships,
    coalesce(sum(j.debit_amount-j.credit_amount) FILTER (WHERE j.account_name='platform_adjustment'),0) support,
    coalesce(sum(j.debit_amount-j.credit_amount) FILTER (WHERE j.account_name='survey_escrow'),0) escrow,
    count(j.id)=0 OR coalesce(sum(j.debit_amount-j.credit_amount),0)<>0 AS incomplete
  FROM transactions t LEFT JOIN surveys s ON t.related_survey_id=s.id
  LEFT JOIN journal_entries j ON j.transaction_id=t.id,window_range
  WHERE t.status='success' AND t.completed_at BETWEEN since AND until
  GROUP BY t.id,s.id
 ), breakdown AS (
   SELECT model, sum(fees) AS fees,
     sum(CASE WHEN type='reward_in' THEN amount ELSE 0 END) AS rewards,
     sum(CASE WHEN type='refund' AND external_provider IS DISTINCT FROM 'ecpay_stage_refund' THEN greatest(escrow,0) ELSE 0 END) AS returned,
     sum(CASE WHEN external_provider IN ('growth_referral','rush_guarantee') THEN support ELSE 0 END) AS subsidy
   FROM ledger GROUP BY model
 )
 SELECT json_build_object(
  'models',coalesce((SELECT json_agg(b) FROM breakdown b),'[]'::json),
  'adPoints',coalesce(sum(ads),0),'subscriptionPoints',coalesce(sum(memberships),0),
  'issuedPoints',coalesce(sum(amount) FILTER (WHERE type='points_in'),0),
  'deposits',coalesce(sum(amount) FILTER (WHERE type='deposit'),0),
  'depositReturns',coalesce(sum(amount) FILTER (WHERE external_provider='ecpay_stage_refund'),0),
  'vouchers',coalesce(sum(amount) FILTER (WHERE type='coin_spend' AND external_provider IS DISTINCT FROM 'member_avatar' AND external_provider IS DISTINCT FROM 'card_buy'),0),
  'adjustments',coalesce(sum(support) FILTER (WHERE type='admin_adjustment'),0),
  'incomplete',count(*) FILTER (WHERE incomplete)
 ) FROM ledger
)`;
