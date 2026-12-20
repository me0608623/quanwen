import { Injectable, Inject, Logger } from '@nestjs/common';
import { eq, desc, sql } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb, DbExecutor } from '../db';
import { respondentProfiles, reputationHistory } from '../db/schema';

export const REJECTION_SUSPENSION = '連續 3 次填答被退件，暫停接案 7 天';

/**
 * Phase 7.1: 統一的信譽分調整服務。
 * 任何修改 reputation_score 的地方都應走這裡，會自動寫一筆 reputation_history。
 */
@Injectable()
export class ReputationService {
  private readonly logger = new Logger(ReputationService.name);

  constructor(@Inject(DB) private readonly db: AppDb) {}

  /**
   * 調整信譽分；自動 clamp 到 0-100，並寫一筆歷史紀錄。
   * @param userId 受試者 user id
   * @param delta  變動量（正負皆可）
   * @param reason 短描述，會顯示在 profile 趨勢圖
   * @returns 變動後分數，或 null（profile 不存在）
   */
  async adjust(userId: string, delta: number, reason: string, executor?: DbExecutor): Promise<number | null> {
    if (delta === 0) return null;

    // Transaction ensures the read and atomic SQL update are not interleaved with
    // other concurrent adjustments; GREATEST/LEAST in the UPDATE enforces [0,100].
    const adjust = async (tx: DbExecutor) => {
      const rows = await tx
        .select({ id: respondentProfiles.id, reputationScore: respondentProfiles.reputationScore })
        .from(respondentProfiles)
        .where(eq(respondentProfiles.userId, userId))
        .limit(1).for('update');

      const profile = rows[0];
      if (!profile) return null;

      const newScore = Math.max(0, Math.min(100, profile.reputationScore + delta));
      const actualDelta = newScore - profile.reputationScore;

      await tx
        .update(respondentProfiles)
        .set({
          reputationScore: sql`GREATEST(0, LEAST(100, reputation_score + ${delta}))`,
          updatedAt: new Date(),
        })
        .where(eq(respondentProfiles.id, profile.id));

      if (actualDelta !== 0) {
        await tx.insert(reputationHistory).values({
          userId,
          delta: actualDelta,
          newScore,
          reason: reason.slice(0, 200),
        });
      }

      this.logger.log(`Reputation ${userId}: ${profile.reputationScore} → ${newScore} (Δ${actualDelta}, reason: ${reason})`);
      return newScore;
    };
    return executor ? adjust(executor) : this.db.transaction(adjust);
  }

  /** 取最近 N 筆歷史（給 profile mini chart 用）*/
  async getHistory(userId: string, limit = 20) {
    return this.db
      .select({
        id: reputationHistory.id,
        delta: reputationHistory.delta,
        newScore: reputationHistory.newScore,
        reason: reputationHistory.reason,
        createdAt: reputationHistory.createdAt,
      })
      .from(reputationHistory)
      .where(eq(reputationHistory.userId, userId))
      .orderBy(desc(reputationHistory.createdAt))
      .limit(limit);
  }
}
