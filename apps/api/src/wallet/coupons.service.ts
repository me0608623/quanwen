import { randomBytes } from 'node:crypto';
import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb } from '../db';
import { userCoupons } from '../db/schema';

/**
 * 用戶優惠券夾(user_coupons)。
 *
 * 企業品牌問卷(surveys.is_brand_survey)通過品質審核後發放優惠券,
 * 存放於 /wallet 優惠券夾。同一份填答只發一張(response_id 唯一,冪等)。
 */
@Injectable()
export class CouponsService {
  private readonly logger = new Logger(CouponsService.name);

  constructor(@Inject(DB) private readonly db: AppDb) {}

  async issueForResponse(input: {
    userId: string;
    surveyId: string;
    responseId: string;
    brandName: string | null;
    title: string;
    code?: string | null;
    expiresAt: Date | null;
  }, db: Pick<AppDb, 'insert'> = this.db): Promise<void> {
    if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) return;
    await db
      .insert(userCoupons)
      .values({
        userId: input.userId,
        surveyId: input.surveyId,
        responseId: input.responseId,
        brandName: input.brandName,
        title: input.title,
        // Ignore shared legacy survey codes, including on appeal/retry.
        code: 'QW-' + randomBytes(10).toString('hex').toUpperCase(),
        expiresAt: input.expiresAt,
      })
      .onConflictDoNothing();
    this.logger.log(
      `優惠券發放 user=${input.userId.slice(0, 8)} survey=${input.surveyId.slice(0, 8)} title=${input.title}`,
    );
  }

  async listForUser(userId: string) {
    const coupons = await this.db
      .select({
        id: userCoupons.id,
        surveyId: userCoupons.surveyId,
        brandName: userCoupons.brandName,
        title: userCoupons.title,
        code: userCoupons.code,
        status: userCoupons.status,
        expiresAt: userCoupons.expiresAt,
        acquiredAt: userCoupons.acquiredAt,
      })
      .from(userCoupons)
      .where(eq(userCoupons.userId, userId))
      .orderBy(desc(userCoupons.acquiredAt));
    const now = Date.now();
    return coupons.map((coupon) => {
      const expired = coupon.expiresAt && coupon.expiresAt.getTime() <= now;
      const status = coupon.status === 'active' && expired ? 'expired' : coupon.status;
      return { ...coupon, status, code: status === 'active' ? coupon.code : null };
    });
  }

  // This is a personal record, not redemption with a merchant.
  async markUsed(userId: string, id: string) {
    const [changed] = await this.db.update(userCoupons)
      .set({ status: 'used' })
      .where(and(
        eq(userCoupons.id, id), eq(userCoupons.userId, userId), eq(userCoupons.status, 'active'),
        or(isNull(userCoupons.code), sql`${userCoupons.code} !~ '^QW-[A-F0-9]{20}$'`),
        or(isNull(userCoupons.expiresAt), gt(userCoupons.expiresAt, sql`now()`)),
      )).returning({ id: userCoupons.id });
    if (!changed) throw new ConflictException('找不到可使用的優惠券，請重新整理。');
    return { id: changed.id, status: 'used' };
  }
}
