import { recommendationReport } from './recommendation-report';
import { runtimeHealth } from './runtime-health';
import { journeyReport } from './journey';
import { retention } from './retention';
import { pilotVisible } from '../responses/pilot-access';
import { monitorStatus } from '../deployment/preview-monitor';
import { operatingMargin } from './operating-margin';
import { Controller, Get, Header, Inject, Query, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type AppDb } from '../db';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { acceptedResponse } from '../wallet/reward-eligibility';

const period = z.enum(['1', '7', '30', '90']).default('7');
export function bounds(days: number, now: Date) {
  const end = now.toISOString();
  return sql`SELECT ${end}::timestamptz AS until,
   (date_trunc('day', ${end}::timestamptz AT TIME ZONE 'Asia/Taipei') -
    (${days}::integer-1)*interval '1 day') AT TIME ZONE 'Asia/Taipei' AS since`;
}

// Use one snapshot for all cohorts. Current moderation decisions are applied
// to the date of submission, including decisions made after an appeal.
export async function operations(db: AppDb, days: number, now = new Date()) {
  const result = await db.execute(sql`WITH window_range AS (${bounds(days, now)}),
  activity AS (
    SELECT (created_at AT TIME ZONE 'Asia/Taipei')::date AS day, 1 joined,0 published,0 submitted,0 valid,0 pending
    FROM users,window_range WHERE created_at BETWEEN since AND until AND deleted_at IS NULL
      AND role<>'admin' AND email NOT LIKE '%@guest.quanwen.local'
    UNION ALL
    SELECT (published_at AT TIME ZONE 'Asia/Taipei')::date,0,1,0,0,0
      FROM surveys,window_range WHERE published_at BETWEEN since AND until AND ${pilotVisible(null,sql`surveys.id`)}
    UNION ALL
    SELECT (submitted_at AT TIME ZONE 'Asia/Taipei')::date,0,0,1,CASE WHEN ${acceptedResponse} THEN 1 ELSE 0 END,
      CASE WHEN status='pending_review' OR (status='submitted' AND NOT coalesce(${acceptedResponse},false)) THEN 1 ELSE 0 END
    FROM survey_responses,window_range WHERE status<>'in_progress' AND submitted_at BETWEEN since AND until AND ${pilotVisible(null,sql`survey_responses.survey_id`)}
  ), daily AS (
    SELECT d::date::text AS day,coalesce(sum(joined),0) AS joined,coalesce(sum(published),0) AS published,
      coalesce(sum(submitted),0) AS submitted,coalesce(sum(valid),0) AS valid,coalesce(sum(pending),0) AS pending
    FROM window_range CROSS JOIN LATERAL generate_series(since AT TIME ZONE 'Asia/Taipei',
      until AT TIME ZONE 'Asia/Taipei',interval '1 day') d
    LEFT JOIN activity ON day=d::date GROUP BY d
  ), ads AS (
    SELECT e.*,p.survey_id FROM promotion_events e JOIN promotions p ON p.id=e.campaign_id,window_range
    WHERE e.viewed_at BETWEEN since AND until
  ), attribution AS (
    SELECT DISTINCT ON (r.id) r.id AS response, e.id
    FROM survey_responses r JOIN promotions p ON p.survey_id=r.survey_id
    JOIN promotion_events e ON e.campaign_id=p.id AND e.viewer_id=r.respondent_id,window_range
    WHERE r.status IN ('submitted','rewarded') AND r.submitted_at BETWEEN since AND until
      AND e.clicked_at<=r.submitted_at AND e.clicked_at>r.submitted_at-interval '7 days'
    ORDER BY r.id,e.clicked_at DESC,e.id DESC
  ), brand AS (
    SELECT e.name, count(c.id) issued, count(cr.coupon_id) redeemed
    FROM merchant_campaigns m JOIN promotion_enterprises e ON e.id=m.enterprise_id
    JOIN user_coupons c ON c.survey_id=m.survey_id
    LEFT JOIN coupon_redemptions cr ON cr.coupon_id=c.id,window_range
    WHERE c.acquired_at BETWEEN since AND until AND ${pilotVisible(null,sql`m.survey_id`)}
    GROUP BY e.id,e.name ORDER BY count(cr.coupon_id)::numeric/count(c.id) DESC,issued DESC,e.id LIMIT 10
  ), pace AS (
    SELECT s.id,s.title,s.target_count AS target,s.expires_at AS deadline,count(r.id) AS valid,
       round(100*extract(epoch FROM until-s.published_at) / nullif(extract(epoch FROM s.expires_at-s.published_at),0)) AS elapsed
    FROM surveys s LEFT JOIN (SELECT id,survey_id FROM survey_responses WHERE ${acceptedResponse}) r
     ON r.survey_id=s.id CROSS JOIN window_range
    WHERE s.status='published' AND s.external_url IS NULL AND s.expires_at>until AND s.published_at<until AND ${pilotVisible(null,sql`s.id`)}
    GROUP BY s.id,until HAVING count(r.id)<s.target_count*extract(epoch FROM until-s.published_at)/
     nullif(extract(epoch FROM s.expires_at-s.published_at),0)
    ORDER BY s.expires_at,s.id LIMIT 10
  )
  SELECT json_build_object(
    'daily',(SELECT json_agg(daily ORDER BY day) FROM daily),
    'finance',${operatingMargin},
    'cash',(SELECT coalesce(sum(cash_balance),0) FROM wallets),
    'locked',(SELECT coalesce(sum(locked_cash),0) FROM wallets),
    'rewards',(SELECT coalesce(sum(amount),0) FROM transactions WHERE type='reward_in' AND status='success' AND completed_at BETWEEN since AND until),
    'spent',(SELECT coalesce(sum(amount),0) FROM transactions WHERE type='coin_spend' AND status='success' AND completed_at BETWEEN since AND until),
    'invites',(SELECT count(*) FROM referrals WHERE created_at BETWEEN since AND until),
    'activated',(SELECT count(*) FROM referrals WHERE created_at BETWEEN since AND until AND paid_at<=until),
    'views',(SELECT count(*) FROM ads),
    'clicks',(SELECT count(*) FROM ads WHERE clicked_at<=until),
    'surveyClicks',(SELECT count(*) FROM ads WHERE clicked_at<=until AND survey_id IS NOT NULL),
    'conversions',(SELECT count(DISTINCT a.id) FROM attribution a JOIN ads ON a.id=ads.id),
    'brands',coalesce((SELECT json_agg(brand) FROM brand),'[]'::json),
    'slow',coalesce((SELECT json_agg(pace) FROM pace),'[]'::json),
    'since',since,'until',until
  ) AS data FROM window_range`);
  return result.rows[0].data;
}

@Controller('admin/operations')
@UseGuards(JwtAuthGuard, AdminGuard)
export class OperationsController {
  constructor(@Inject(DB) private readonly db: AppDb) {}
  @Get('health')
  @Header('Cache-Control', 'private, no-store')
  health() { return runtimeHealth(this.db); }

  @Get('recommendations')
  @Header('Cache-Control', 'private, no-store')
  picks(@Query('days', new ZodValidationPipe(period)) days: string) {
    return recommendationReport(this.db, Number(days));
  }

  @Get('journey')
  @Header('Cache-Control', 'private, no-store')
  taskJourney(@Query('days', new ZodValidationPipe(period)) days: string) {
    return journeyReport(this.db, Number(days));
  }

  @Get('retention')
  @Header('Cache-Control', 'private, no-store')
  retentionReport(@Query('weeks', new ZodValidationPipe(z.enum(['8', '12', '26']).default('8'))) weeks: string) {
    return retention(this.db, Number(weeks));
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async report(@Query('days', new ZodValidationPipe(period)) days: string) {
    const report = await operations(this.db, Number(days));
    if (process.env.QUANWEN_PREVIEW !== '1' || process.env.QW_TEST_PROJECT_REF !== 'ocjpoevqxedjglxarteh')
      return report;
    return { ...(report as object), monitor: await monitorStatus(this.db) };
  }
}
