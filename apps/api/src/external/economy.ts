import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { closeDays, closedDays, notifyOverdue, watch, reviewTotals } from './risk-monitor';
import { limits } from './guards';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DB, type AppDb } from '../db';

// Store only the first observed supply of finite items, never realign it on a discrepancy.
const baseline = sql`INSERT INTO external_stock_baseline(item_id,expected)
  SELECT i.id, i.stock_qty+count(r.id) FILTER (WHERE r.status<>'cancelled')
  FROM point_shop_items i LEFT JOIN point_redemptions r ON i.id=r.item_id
  WHERE i.stock_qty>=0 AND NOT EXISTS(SELECT 1 FROM external_stock_baseline b WHERE b.item_id=i.id)
  GROUP BY i.id,i.stock_qty ON CONFLICT DO NOTHING`;
const checks = sql`
  pool_entries AS (
    SELECT t.id,t.related_survey_id survey,t.external_provider kind,t.status,t.amount,
      coalesce(sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name='survey_escrow'),0) balance,
      coalesce(sum(j.credit_amount) FILTER(WHERE j.account_name='wallet_'||t.user_id::text),0) received,
      count(j.id)=0 OR sum(j.credit_amount-j.debit_amount)<>0 AS broken
    FROM transactions t LEFT JOIN journal_entries j ON t.id=j.transaction_id
    WHERE t.external_provider IN ('pool_lock','pool_prize','pool_refund')
    GROUP BY t.id,t.related_survey_id,t.external_provider,t.status,t.amount
  ), pools AS (
    SELECT p.survey_id, p.amount*p.slots AS fund,p.settled_at,
      count(e.id) FILTER(WHERE e.kind='pool_lock' AND e.amount=p.amount*p.slots AND
        ((p.settled_at IS NULL AND e.status='pending') OR (p.settled_at IS NOT NULL AND e.status='success')))<>1
      OR count(e.id) FILTER(WHERE e.kind='pool_lock')<>1
      OR coalesce(sum(e.balance),0)<>CASE WHEN p.settled_at IS NULL THEN p.amount*p.slots ELSE 0 END
      OR coalesce(sum(e.amount) FILTER(WHERE e.kind='pool_prize'),0)<>coalesce(p.paid,0)
      OR coalesce(sum(e.amount) FILTER(WHERE e.kind='pool_refund'),0)<>coalesce(p.refunded,0)
      OR bool_or(e.broken OR (e.kind<>'pool_lock' AND (e.status<>'success' OR e.received<>e.amount))
         OR (e.kind='pool_prize' AND e.amount<>p.amount)) AS mismatch
    FROM lottery_pools p LEFT JOIN pool_entries e ON p.survey_id=e.survey
    GROUP BY p.survey_id,p.amount,p.slots,p.settled_at,p.paid,p.refunded
  ), coupons AS (
    SELECT c.status='used' used, (c.status='used')<>(r.coupon_id IS NOT NULL)
      OR (r.coupon_id IS NOT NULL AND (m.enterprise_id IS DISTINCT FROM r.enterprise_id
        OR r.redeemed_at<c.acquired_at OR (c.expires_at IS NOT NULL AND r.redeemed_at>=c.expires_at))) mismatch
    FROM user_coupons c LEFT JOIN merchant_campaigns m ON m.survey_id=c.survey_id
    LEFT JOIN coupon_redemptions r ON c.id=r.coupon_id
    WHERE c.code ~ '^QW-[A-F0-9]{20}$' OR r.coupon_id IS NOT NULL
  ), stock AS (
    SELECT i.stock_qty,b.recorded_at,i.id IS NULL OR i.stock_qty<0 OR
      b.expected IS DISTINCT FROM i.stock_qty+count(r.id) FILTER(WHERE r.status<>'cancelled') AS mismatch
    FROM point_shop_items i FULL JOIN external_stock_baseline b ON i.id=b.item_id
    LEFT JOIN point_redemptions r ON i.id=r.item_id WHERE i.stock_qty<>-1 OR b.item_id IS NOT NULL
    GROUP BY i.id,b.item_id,i.stock_qty,b.expected,b.recorded_at
  ), recent AS (
    SELECT member,browser_hash,issued_at FROM external_tickets
    WHERE issued_at>=now()-interval '24 hours' AND (verified_at IS NOT NULL OR review_state IN ('pending','appealed'))
  ), shared AS (
    SELECT browser_hash FROM recent WHERE browser_hash IS NOT NULL GROUP BY browser_hash HAVING count(DISTINCT member)>=2
  ), frequent AS (
    SELECT member FROM recent WHERE issued_at>=now()-interval '1 hour' GROUP BY member HAVING count(*)>=10
  ), signals AS (
    SELECT (SELECT count(*) FROM pools WHERE mismatch) AS pools,
      (SELECT count(*) FROM coupons WHERE mismatch) AS coupons,
      (SELECT count(*) FROM stock WHERE mismatch) AS stock,
      (SELECT count(*) FROM external_campaigns WHERE audit_result->>'ok'='false') AS external,
      (SELECT count(*) FROM external_tickets WHERE platform_review AND review_state IN ('pending','appealed')) AS guarded,
      (SELECT count(*) FROM external_campaigns WHERE settled_at IS NULL AND (sync_failures>=3 OR (source_status->>'missing')::int>0 OR (source_status->>'altered')::int>0 OR (source_status->>'drift')::boolean)) AS changed,
      (SELECT count(*) FROM shared) AS shared,(SELECT count(*) FROM frequent) AS frequent
  )`;

@Injectable()
export class Economy {
  constructor(@Inject(DB) private readonly db: AppDb) {}
  private running = false;
  private previous = '';
  private readonly log = new Logger(Economy.name);
  onApplicationBootstrap() {
    void this.monitor();
  }
  @Interval(300000)
  async monitor() {
    if (this.running) return;
    this.running = true;
    try {
      await closeDays(this.db);
      await notifyOverdue(this.db);
      await this.db.execute(baseline);
      const [row] = (await this.db.execute(sql`WITH ${checks} SELECT * FROM signals`)).rows;
      const values = JSON.stringify(row);
      if (this.previous !== values && Object.values(row).some((n) => Number(n) > 0))
        this.log.warn('問幣營運風險 ' + values);
      this.previous = values;
    } catch {
      this.log.warn('問幣營運檢查失敗，請重新整理報表');
    } finally {
      this.running = false;
    }
  }
  async report(role: string, days: number): Promise<Record<string, unknown>> {
    if (role !== 'admin') throw new ForbiddenException('限管理員查看');
    await closeDays(this.db);
    await this.db.execute(baseline);
    const [row] = (
      await this.db.execute(sql`WITH ${checks},
      calendar AS (SELECT (now() AT TIME ZONE 'Asia/Taipei')::date-n AS day FROM generate_series(0,${days}::int-1) AS n),
      ${watch}, movements AS (
        SELECT (coalesce(t.completed_at,t.created_at) AT TIME ZONE 'Asia/Taipei')::date AS day,
          coalesce(sum(j.debit_amount) FILTER(WHERE j.account_name IN ('escrow_ecpay','escrow_mock','platform_adjustment')),0) issued,
          coalesce(sum(j.credit_amount) FILTER(WHERE t.type='reward_in' AND left(j.account_name,7)='wallet_'),0) paid,
          coalesce(sum(j.credit_amount) FILTER(WHERE t.type='coin_spend' AND j.account_name='voucher_payable'),0) redeemed,
          coalesce(sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name='platform_revenue'),0) fees,
          coalesce(sum(j.debit_amount-j.credit_amount) FILTER(WHERE j.account_name='platform_adjustment' AND t.external_provider IN ('growth_referral','rush_guarantee')),0) subsidy,
          coalesce(sum(j.credit_amount) FILTER(WHERE j.account_name IN ('platform_adjustment','escrow_ecpay','escrow_mock')),0) recovered
        FROM transactions t JOIN journal_entries j ON t.id=j.transaction_id
        WHERE t.status='success' AND coalesce(t.completed_at,t.created_at)>=(SELECT min(day)::timestamp AT TIME ZONE 'Asia/Taipei' FROM calendar)
          AND coalesce(t.completed_at,t.created_at)<=now() GROUP BY 1
      ), daily AS (
        SELECT c.day,coalesce(m.issued,0) issued,coalesce(m.paid,0) paid,coalesce(m.redeemed,0) redeemed,
         coalesce(m.fees,0) fees,coalesce(m.subsidy,0) subsidy,coalesce(m.recovered,0) recovered
         FROM calendar c LEFT JOIN movements m USING(day)
      )
      SELECT
      (SELECT json_build_object('reserved',coalesce(sum(CASE WHEN mode='fixed' THEN pending*amount ELSE least(pending,slots)*amount END),0),
       'ready',coalesce(sum(ready),0)) FROM (SELECT c.id,c.mode,c.amount,c.slots,count(*) pending,count(*) FILTER(WHERE t.approve_after<=now()) ready
       FROM external_campaigns c JOIN external_tickets t ON c.id=t.campaign
       WHERE t.platform_review AND t.review_state IN ('pending','appealed') GROUP BY c.id,c.mode,c.amount,c.slots) h) AS guarded,
      (SELECT coalesce(json_agg(v ORDER BY v.stock,v.name),'[]') FROM (
         SELECT i.name,i.stock_qty stock,count(r.id) FILTER(WHERE r.status='issued') pending,
          coalesce(sum(r.cost_coins) FILTER(WHERE r.status='issued'),0) coins,
          count(r.id) FILTER(WHERE r.status<>'cancelled' AND r.created_at>=(SELECT min(day)::timestamp AT TIME ZONE 'Asia/Taipei' FROM calendar) AND r.created_at<=now()) volume
         FROM point_shop_items i LEFT JOIN point_redemptions r ON i.id=r.item_id AND r.cost_coins IS NOT NULL
         GROUP BY i.id,i.name,i.stock_qty,i.active HAVING i.active OR count(r.id) FILTER(WHERE r.status='issued')>0
      ) v) AS inventory,
      ${closedDays(days)} AS books, ${reviewTotals} AS reviews,
      now() AS checked, (SELECT json_agg(d ORDER BY day DESC) FROM daily d) AS daily,
      (SELECT row_to_json(s) FROM signals s) AS risk,
      (SELECT json_build_object('available',coalesce(sum(cash_balance),0),'locked',coalesce(sum(locked_cash),0)) FROM wallets) AS wallet,
      (SELECT coalesce(sum(credit_amount-debit_amount),0)::float8 FROM journal_entries WHERE account_name='voucher_payable') AS payable,
      (SELECT json_build_object('count',count(*),'reserved',coalesce(sum(fund) FILTER(WHERE settled_at IS NULL),0)) FROM pools) AS pools,
      (SELECT json_build_object('issued',count(*),'used',count(*) FILTER(WHERE used)) FROM coupons) AS coupons,
      (SELECT json_build_object('count',count(*),'since',min(recorded_at),'low',count(*) FILTER(WHERE stock_qty BETWEEN 0 AND 5)) FROM stock) AS stock,
      (SELECT count(*)::int FROM external_campaigns WHERE audited_at IS NULL OR audited_at<now()-interval '1 day') AS waiting`)
    ).rows;
    return { ...row, limits };
  }
}
