import { Injectable, Inject } from '@nestjs/common';
import { eq, desc, sql } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb, DbExecutor } from '../db';
import { surveyResponses, respondentProfiles, reputationHistory } from '../db/schema';

export const REJECTION_SUSPENSION = '連續 3 次填答被退件，暫停接案 7 天';

/**
 * Phase 7.1: 統一的信譽分調整服務。
 * 任何修改 reputation_score 的地方都應走這裡，會自動寫一筆 reputation_history。
 */
@Injectable()
export class ReputationService {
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
    const adjust = async (tx: DbExecutor) =>
      (await ReputationService.change(tx, userId, delta, reason))?.score ?? null;
    return executor ? adjust(executor) : this.db.transaction(adjust);
  }

  private static async change(tx: DbExecutor, userId: string, delta: number, reason: string) {
    const rows = await tx
      .select({ id: respondentProfiles.id, reputationScore: respondentProfiles.reputationScore })
      .from(respondentProfiles)
      .where(eq(respondentProfiles.userId, userId))
      .limit(1)
      .for('update');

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

    return { score: newScore, actualDelta, id: profile.id };
  }

  // Caller owns the transition to rejected. Record even a zero debit for an exact appeal reversal.
  static async recordRejection(tx: DbExecutor, userId: string, responseId: string) {
    const change = await this.change(tx, userId, -5, '填答未通過品質審核');
    const debit = -(change?.actualDelta ?? 0);
    await tx
      .update(surveyResponses)
      .set({
        qualityBreakdown: sql`COALESCE(${surveyResponses.qualityBreakdown}, '{}'::jsonb)
        || jsonb_build_object('reputationDebit', ${debit}::int)`,
      })
      .where(eq(surveyResponses.id, responseId));
    if (!change) return;
    const recent = await tx
      .select({ status: surveyResponses.status, id: surveyResponses.id })
      .from(surveyResponses)
      .where(sql`respondent_id=${userId} AND status IN ('rejected','submitted','rewarded')`)
      .orderBy(desc(surveyResponses.submittedAt))
      .limit(3);
    if (
      recent.length !== 3 ||
      !recent.some((r) => r.id === responseId) ||
      !recent.every((r) => r.status === 'rejected')
    )
      return;
    const until = new Date(Date.now() + 7 * 86400000);
    const [held] = await tx
      .update(respondentProfiles)
      .set({ suspendedUntil: until, suspendedReason: REJECTION_SUSPENSION, updatedAt: new Date() })
      .where(sql`id=${change.id} AND (suspended_until IS NULL OR suspended_until <= now())`)
      .returning({ id: respondentProfiles.id });
    if (held) return until;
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
