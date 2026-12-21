import { pilotVisible } from './pilot-access';
import { Body, ConflictException, Controller, Get, Inject, NotFoundException, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb, type DbExecutor } from '../db';
import { publisher, type Publisher } from './enterprises';

const ticket = z.object({ code: z.string().trim().toUpperCase().regex(/^QW-[0-9A-F]{20}$/, '券碼格式不正確') }).strict();
const redemption = ticket.extend({
  store: z.string().trim().min(1).max(60),
  visit: z.enum(['new', 'returning', 'unknown']),
});
type Request = { user: Publisher };

@Controller('promotions/merchant')
@UseGuards(JwtAuthGuard)
@Throttle({ medium: { ttl: 60000, limit: 45 } })
export class MerchantController {
  constructor(@Inject(DB) private readonly db: AppDb) {}

  private async find(tx: DbExecutor, owner: string, code: string) {
    const { rows: [item] } = await tx.execute(sql`
      SELECT c.id,c.title,c.expires_at,e.id AS enterprise_id,c.status,
        c.expires_at <= clock_timestamp() AS expired
      FROM user_coupons c JOIN merchant_campaigns m ON m.survey_id=c.survey_id
      JOIN promotion_enterprises e ON e.id=m.enterprise_id
      WHERE c.code=${code} AND c.user_id<>${owner} AND e.owner_id=${owner} AND e.status='approved'
      FOR UPDATE OF c FOR SHARE OF e`);
    if (!item) throw new NotFoundException('查無本企業可核銷的券碼');
    if (item.status === 'used') throw new ConflictException('此券已核銷，請勿重複使用');
    if (item.expired || item.status !== 'active') throw new ConflictException('此券已過期或失效');
    return item;
  }

  @Post('inspect')
  async inspect(@Req() req: Request, @Body(new ZodValidationPipe(ticket)) input: z.infer<typeof ticket>) {
    const item = await this.find(this.db, publisher(req.user), input.code);
    return { title: item.title, expiresAt: item.expires_at };
  }

  @Post('redeem')
  async redeem(@Req() req: Request, @Body(new ZodValidationPipe(redemption)) input: z.infer<typeof redemption>) {
    const owner = publisher(req.user);
    return this.db.transaction(async tx => {
      const item = await this.find(tx, owner, input.code);
      const result = await tx.execute(sql`UPDATE user_coupons SET status='used'
        WHERE id=${item.id} AND status='active' AND (expires_at IS NULL OR expires_at>clock_timestamp())
        RETURNING id`);
      if (!result.rows.length) throw new ConflictException('此券已失效');
      await tx.execute(sql`INSERT INTO coupon_redemptions(coupon_id,enterprise_id,operator_id,store,visit)
        VALUES (${item.id},${item.enterprise_id},${owner},${input.store},${input.visit})`);
      return { title: item.title, store: input.store };
    });
  }

  @Get('report')
  async report(@Req() req: Request) {
    const owner = publisher(req.user);
    // Compute totals directly to avoid counting the same visitor across campaigns.
    const { rows } = await this.db.execute(sql`
      WITH campaigns AS (
        SELECT m.survey_id,m.enterprise_id,s.title,
          COALESCE((SELECT SUM(p.spent) FROM promotions p WHERE p.enterprise_id=m.enterprise_id
            AND p.survey_id=m.survey_id),0) AS cost
        FROM merchant_campaigns m JOIN surveys s ON s.id=m.survey_id
        JOIN promotion_enterprises e ON e.id=m.enterprise_id
        WHERE e.owner_id=${owner} AND e.status='approved' AND ${pilotVisible(null,sql`m.survey_id`)}
      ), tickets AS (
        SELECT m.*,c.id,c.user_id,r.redeemed_at,r.store,r.visit,
          row_number() OVER (PARTITION BY m.survey_id ORDER BY c.id) AS seq
        FROM campaigns m LEFT JOIN user_coupons c ON c.survey_id=m.survey_id AND c.code ~ '^QW-[A-F0-9]{20}$'
        LEFT JOIN coupon_redemptions r ON r.coupon_id=c.id AND r.enterprise_id=m.enterprise_id
      )
      SELECT CASE WHEN GROUPING(store)=0 THEN 'store' WHEN GROUPING(survey_id)=0 THEN 'survey' ELSE 'total' END AS kind,
        survey_id AS id,title,store,count(id)::int AS issued,count(redeemed_at)::int AS redeemed,
        (count(DISTINCT user_id) FILTER (WHERE redeemed_at IS NOT NULL))::int AS visitors,
        (count(*) FILTER (WHERE visit='new'))::int AS fresh,
        (count(*) FILTER (WHERE visit IN ('new','returning')))::int AS known,
        COALESCE(SUM(cost) FILTER (WHERE seq=1),0)::int AS cost,max(redeemed_at) AS latest
      FROM tickets GROUP BY GROUPING SETS ((),(survey_id,title),(store))
      HAVING GROUPING(store)=1 OR store IS NOT NULL ORDER BY latest DESC NULLS LAST,title,store`);
    return {
      total: rows.find(row => row.kind === 'total'),
      surveys: rows.filter(row => row.kind === 'survey'),
      stores: rows.filter(row => row.kind === 'store').map(({ store, redeemed, visitors, fresh, known, latest }) =>
        ({ store, redeemed, visitors, fresh, known, latest })),
    };
  }
}
