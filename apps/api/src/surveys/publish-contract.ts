import { reservePool } from '../wallet/lottery-pool';
import { BadRequestException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { surveys } from '../db/schema';
import type { WalletService } from '../wallet/wallet.service';

export type DeadlineTier = 'standard' | 'express' | 'urgent' | 'critical';

export const RUSH_TIERS: Record<DeadlineTier, { days: number; multiplier: number }> = {
  standard: { days: 14,  multiplier: 1.00 },
  express:  { days: 7,   multiplier: 1.20 },
  urgent:   { days: 3,   multiplier: 1.50 },
  critical: { days: 1,   multiplier: 1.75 },
};

export function applyRushMultiplier(basePoints: number, tier: DeadlineTier): number {
  return Math.round(basePoints * RUSH_TIERS[tier].multiplier);
}

export function tierExpiresAt(tier: DeadlineTier, from = new Date()): Date {
  return new Date(from.getTime() + RUSH_TIERS[tier].days * 86400000);
}

// The caller holds the survey row lock until the budget and merchant records commit.
export async function publishContract(tx: DbExecutor, survey: typeof surveys.$inferSelect, wallet: WalletService) {
  const now = new Date();
  if (survey.rewardMode === 'lottery' && !survey.lotteryTermsAcceptedAt)
    throw new BadRequestException('抽獎問卷發布前必須接受獎品履約條款');
  const funded = survey.rewardMode === 'fixed' && survey.rewardPoints > 0 && !survey.externalUrl;
  const expiresAt = survey.lotteryCoinAmount
    ? (survey.lotteryDrawMode === 'scheduled' ? survey.lotteryDrawAt : tierExpiresAt('standard', now))
    : funded ? tierExpiresAt(survey.deadlineTier as DeadlineTier, now) : survey.expiresAt;
  if ((expiresAt && expiresAt <= now) || (survey.autoCloseAt && survey.autoCloseAt <= now))
    throw new BadRequestException('問卷截止時間已過，請重新設定');
  if (funded && survey.deadlineTier === 'critical' &&
      ((survey.autoCloseAt && survey.autoCloseAt < expiresAt!) ||
       (survey.autoCloseAfterN && survey.autoCloseAfterN < survey.targetCount))) {
    throw new BadRequestException('超急方案需完整開放 24 小時或收滿目標份數，請移除提早截止條件');
  }
  let couponBrand: string | null = null;
  if (survey.isBrandSurvey) {
    if (survey.type !== 'standard' || survey.externalUrl || survey.rewardMode !== 'fixed')
      throw new BadRequestException('只有站內一般問卷的固定獎勵可加發優惠券');
    if (!survey.couponTitle || !survey.couponExpiresAt || survey.couponExpiresAt <= (expiresAt ?? now))
      throw new BadRequestException('請填寫優惠內容，券的到期時間須晚於問卷截止時間');
    const { rows: [company] } = await tx.execute(sql`SELECT id,name FROM promotion_enterprises
      WHERE owner_id=${survey.surveyorId} AND status='approved' FOR SHARE`);
    if (!company) throw new BadRequestException('請先在企業推廣完成企業認證');
    couponBrand = String(company.name);
    await tx.execute(sql`INSERT INTO merchant_campaigns(survey_id,enterprise_id)
      VALUES (${survey.id},${company.id})`);
  }
  await tx.update(surveys).set({ status: 'published', publishedAt: now, updatedAt: now, aiRejectReason: null, expiresAt, couponBrand, couponCode: null })
    .where(eq(surveys.id, survey.id));
  if (survey.lotteryCoinAmount) await reservePool(tx,survey);
  else if (!survey.externalUrl) await wallet.lockSurveyBudget(survey.surveyorId, survey.id, tx);
}
