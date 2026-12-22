import { Optional } from '@nestjs/common';
import { WorkQueue } from '../db/work-queue';
import { maskIdentifiers } from '../common/pii';
import { reviewContext } from './review-context';
import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { and, eq, desc, inArray, isNull, sql } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb } from '../db';
import {
  responseAppeals,
  respondentProfiles,
  surveyResponses,
  surveys,
  transactions,
} from '../db/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { QualityAuditService } from './quality-audit.service';
import { REJECTION_SUSPENSION, ReputationService } from './reputation.service';
import { CouponsService } from '../wallet/coupons.service';
import { WalletService } from '../wallet/wallet.service';

@Injectable()
export class AppealsService {
  private readonly logger = new Logger(AppealsService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly notifications: NotificationsService,
    private readonly qualityAudit: QualityAuditService,
    private readonly reputation: ReputationService,
    private readonly wallet: WalletService,
    private readonly coupons: CouponsService,
    @Optional() private readonly jobs?: WorkQueue,
  ) {}

  /** 受試者：對 rejected response 提出申訴 */
  async createAppeal(responseId: string, respondentId: string, reason: string) {
    if (!reason || reason.trim().length < 5) {
      throw new BadRequestException('申訴原因至少需 5 字');
    }

    // 確認 response 存在、屬於該受試者、狀態為 rejected
    const respRows = await this.db
      .select({
        id: surveyResponses.id,
        respondentId: surveyResponses.respondentId,
        status: surveyResponses.status,
      })
      .from(surveyResponses)
      .where(eq(surveyResponses.id, responseId))
      .limit(1);
    const resp = respRows[0];
    if (!resp) throw new NotFoundException('填答紀錄不存在');
    if (resp.respondentId !== respondentId) {
      throw new ForbiddenException('無權對此填答申訴');
    }
    if (resp.status !== 'rejected') {
      throw new BadRequestException('僅退件的填答可申訴');
    }

    // Serialize filing with the draw. Once filed, a pending appeal holds the pool.
    const [appeal] = await this.db.transaction(async tx => {
      const [pool] = await tx.select({drawn:surveys.lotteryDrawnAt}).from(surveys)
        .where(and(sql`${surveys.id}=(SELECT survey_id FROM survey_responses WHERE id=${responseId})`,
          sql`${surveys.lotteryCoinAmount} IS NOT NULL`)).for('update');
      if (pool?.drawn) throw new ConflictException('問幣獎池已開獎，如有爭議請聯絡平台複核');
      return tx.insert(responseAppeals)
        .values({ responseId, respondentId, reason: reason.trim().slice(0, 2000) })
        .onConflictDoNothing({ target: responseAppeals.responseId })
        .returning();
    });
    if (!appeal) throw new ConflictException('此填答已提交過申訴');

    this.logger.log(`受試者 ${respondentId} 申訴 response=${responseId}`);
    return { message: '申訴已提交，請等待管理員處理', appeal };
  }

  /** 受試者：查看自己的申訴狀態列表 */
  async getMyAppeals(respondentId: string) {
    const rows = await this.db
      .select({
        id: responseAppeals.id,
        responseId: responseAppeals.responseId,
        reason: responseAppeals.reason,
        status: responseAppeals.status,
        adminNote: responseAppeals.adminNote,
        createdAt: responseAppeals.createdAt,
        resolvedAt: responseAppeals.resolvedAt,
      })
      .from(responseAppeals)
      .where(eq(responseAppeals.respondentId, respondentId))
      .orderBy(desc(responseAppeals.createdAt));
    // 舊紀錄可能含未遮蔽的管理員說明，受試者自己的申訴原文保持不變。
    return rows.map(row => ({ ...row, adminNote: row.adminNote && maskIdentifiers(row.adminNote) }));
  }

  /** Admin：列出申訴 */
  async listAppeals(status?: 'pending' | 'approved' | 'dismissed') {
    const condition = status ? eq(responseAppeals.status, status) : undefined;
    const rows = await this.db
      .select({
        id: responseAppeals.id,
        responseId: responseAppeals.responseId,
        payment: transactions.status,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
        qualityBreakdown: surveyResponses.qualityBreakdown,
        suspiciousFlags: surveyResponses.suspiciousFlags,
        reason: responseAppeals.reason,
        status: responseAppeals.status,
        adminNote: responseAppeals.adminNote,
        createdAt: responseAppeals.createdAt,
        resolvedAt: responseAppeals.resolvedAt,
        // 帶入 response context 方便 admin 判斷
        surveyId: surveyResponses.surveyId,
        qualityScore: surveyResponses.qualityScore,
        surveyTitle: surveys.title,
        rewardPoints: surveys.rewardPoints,
        rewardMode: surveys.rewardMode,
        lotteryPrize: surveys.lotteryPrize,
      })
      .from(responseAppeals)
      .innerJoin(surveyResponses, eq(responseAppeals.responseId, surveyResponses.id))
      .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
      .leftJoin(transactions, and(eq(transactions.relatedResponseId, surveyResponses.id),
        eq(transactions.userId, responseAppeals.respondentId), eq(transactions.type, 'reward_in')))
      .where(condition)
      .orderBy(desc(responseAppeals.createdAt))
      .limit(200);
    return rows.map(({ payment, qualityBreakdown, suspiciousFlags, ...row }) => ({
      ...row,
      surveyTitle: maskIdentifiers(row.surveyTitle),
      reason: maskIdentifiers(row.reason),
      adminNote: row.adminNote && maskIdentifiers(row.adminNote),
      ...reviewContext(qualityBreakdown, suspiciousFlags),
      rewardStatus: row.status !== 'approved' || row.rewardMode !== 'fixed' || row.rewardPoints <= 0
        ? null : payment === 'success' ? 'paid' : 'pending',
    }));
  }

  /** Admin：通過申訴 — 補回配額、恢復有效填答、補發固定獎勵、恢復實際扣分 */
  async approveAppeal(appealId: string, adminId: string, adminNote?: string) {
    const appeal = await this.loadAppealForResolve(appealId);

    const safeNote = adminNote ? maskIdentifiers(adminNote).slice(0, 500) : null;

    // 1) 改判 response 狀態為 rewarded（直接給獎勵）
    const respRows = await this.db
      .select({
        id: surveyResponses.id,
        surveyId: surveyResponses.surveyId,
        respondentId: surveyResponses.respondentId,
        status: surveyResponses.status,
      })
      .from(surveyResponses)
      .where(eq(surveyResponses.id, appeal.responseId))
      .limit(1);
    const resp = respRows[0];
    if (!resp) throw new NotFoundException('填答紀錄不存在');

    if (resp.status !== 'rejected') {
      throw new ConflictException('填答已不是退件狀態，無法重複恢復資格');
    }

    const surveyRows = await this.db
      .select({
        id: surveys.id,
        type: surveys.type,
        isBrandSurvey: surveys.isBrandSurvey,
        couponTitle: surveys.couponTitle,
        couponCode: surveys.couponCode,
        couponBrand: surveys.couponBrand,
        couponExpiresAt: surveys.couponExpiresAt,
        rewardPoints: surveys.rewardPoints,
        rewardMode: surveys.rewardMode,
        lotteryDrawnAt: surveys.lotteryDrawnAt,
        surveyorId: surveys.surveyorId,
        title: surveys.title,
      })
      .from(surveys)
      .where(eq(surveys.id, resp.surveyId))
      .limit(1);
    const survey = surveyRows[0];
    if (!survey) throw new NotFoundException('問卷不存在');
    if (survey.rewardMode === 'lottery' && survey.lotteryDrawnAt) {
      throw new ConflictException('抽獎已完成，無法再補入參與名單');
    }

    const mutual = survey.type === 'mutual';
    const now = new Date();
    await this.db.transaction(async (tx) => {
      const [claimed] = await tx.update(surveyResponses)
        .set({ status: mutual ? 'submitted' : 'rewarded' })
        .where(and(eq(surveyResponses.id, resp.id), eq(surveyResponses.status, 'rejected'),
          eq(surveyResponses.respondentId, appeal.respondentId)))
        .returning({ id:surveyResponses.id, breakdown:surveyResponses.qualityBreakdown });
      if (!claimed) throw new ConflictException('無法重複恢復填答資格');

      // 互惠申訴不改一般問卷配額、不發問幣，也不重啟已取消的配對。
      if (!mutual) {
        const quota = await tx
          .update(surveys)
          .set({ completedCount: sql`${surveys.completedCount} + 1` })
          .where(and(
            eq(surveys.id, survey.id),
            survey.rewardMode === 'lottery'
              ? and(inArray(surveys.status, ['published', 'closed']), isNull(surveys.lotteryDrawnAt))
              : eq(surveys.status, 'published'),
            sql`${surveys.completedCount} < ${surveys.targetCount}`,
          ))
          .returning({ completedCount: surveys.completedCount, targetCount: surveys.targetCount });
        if (quota.length === 0) {
          throw new ConflictException('問卷已達配額或不再開放，無法恢復此填答資格');
        }
        if (quota[0].completedCount >= quota[0].targetCount) {
          await tx
            .update(surveys)
            .set({ status: 'closed' })
            .where(eq(surveys.id, survey.id));
        }
      }

      const resolved = await tx
        .update(responseAppeals)
        .set({
          status: 'approved',
          adminNote: safeNote,
          resolvedBy: adminId,
          resolvedAt: now,
        })
        .where(and(eq(responseAppeals.id, appealId), eq(responseAppeals.status, 'pending')))
        .returning({ id: responseAppeals.id });
      if (resolved.length === 0) throw new ConflictException('此申訴已被其他管理員處理');
      if (!mutual && survey.isBrandSurvey && survey.couponTitle) {
        await this.coupons.issueForResponse({
          userId: resp.respondentId, responseId: resp.id, surveyId: survey.id,
          brandName: survey.couponBrand, title: survey.couponTitle,
          expiresAt: survey.couponExpiresAt,
        }, tx);
      }
      if (!mutual && survey.rewardMode === 'fixed' && survey.rewardPoints > 0) {
        await this.jobs?.enqueue(tx, 'reward', resp.id, 60);
      }
      const debit = (claimed.breakdown as {reputationDebit?:number}|null)?.reputationDebit;
      // Legacy decisions predate the debit record and used the original five-point policy.
      const restore = mutual ? Math.max(0, Math.min(3, debit ?? 0))
        : debit === undefined ? 5 : Math.max(0, Math.min(5, debit));
      if (restore) await this.reputation.adjust(resp.respondentId, restore, '申訴通過補償', tx);
      // Only lift an automatic three-rejection hold if this response was part of it.
      const recent = tx.select({ id: surveyResponses.id }).from(surveyResponses)
        .where(and(eq(surveyResponses.respondentId, resp.respondentId),
          inArray(surveyResponses.status, ['rejected', 'rewarded', 'submitted'])))
        .orderBy(desc(surveyResponses.submittedAt)).limit(3);
      await tx.update(respondentProfiles)
        .set({ suspendedUntil: null, suspendedReason: null, updatedAt: now })
        .where(and(eq(respondentProfiles.userId, resp.respondentId),
          eq(respondentProfiles.suspendedReason, REJECTION_SUSPENSION),
          sql`${resp.id}::uuid IN (${recent})`));
    });

    // 2) 補發獎勵（透過 wallet service）。
    //    付款結果決定通知措辭：不可在實際 pending/失敗 時謊稱「已補發」。
    let rewardStatus: 'paid' | 'pending' | null = null;
    if (!mutual && survey.rewardMode === 'fixed' && survey.rewardPoints > 0) {
      try {
        const outcome = await this.wallet.issueReward({
          surveyId: survey.id,
          responseId: resp.id,
          respondentId: resp.respondentId,
          surveyorId: survey.surveyorId,
          rewardAmount: survey.rewardPoints,
        });
        rewardStatus = outcome.status === 'pending' ? 'pending' : 'paid';
      } catch {
        rewardStatus = 'pending';
        this.logger.error(`申訴通過補發獎勵失敗 responseId=${resp.id}`);
      }
    }

    const resultMessage = mutual
      ? '互惠申訴已通過，已依原紀錄返還實扣信譽分，原配對維持結束。'
      : survey.rewardMode === 'lottery'
      ? '申訴已通過，抽獎資格已恢復。'
      : rewardStatus === 'paid'
        ? `申訴已通過，獎勵 ${survey.rewardPoints} 問幣已補發。`
        : rewardStatus === 'pending'
          ? `申訴已通過，${survey.rewardPoints} 問幣待入帳，已列入管理員補發清單。`
          : '申訴已通過，填答已恢復為有效。';
    await this.notifications.create({
      userId: resp.respondentId,
      type: 'system',
      title: `申訴成功：「${maskIdentifiers(survey.title)}」`,
      body: `${resultMessage}${safeNote ? `\n管理員說明：${safeNote}` : ''}`,
      metadata: { appealId, responseId: resp.id },
    }).catch(() => this.logger.warn(`申訴通過通知失敗 appealId=${appealId}`));

    return { message: resultMessage, rewardStatus, appealId };
  }

  /** Admin：駁回申訴 */
  async dismissAppeal(appealId: string, adminId: string, adminNote: string) {
    if (!adminNote || adminNote.trim().length < 5) {
      throw new BadRequestException('駁回需附說明（至少 5 字）');
    }

    const appeal = await this.loadAppealForResolve(appealId);

    const now = new Date();
    const safeNote = maskIdentifiers(adminNote.trim()).slice(0, 500);
    const [dismissed] = await this.db
      .update(responseAppeals)
      .set({
        status: 'dismissed',
        adminNote: safeNote,
        resolvedBy: adminId,
        resolvedAt: now,
      })
      .where(and(eq(responseAppeals.id, appealId), eq(responseAppeals.status, 'pending')))
      .returning({ id: responseAppeals.id });
    if (!dismissed) throw new ConflictException('此申訴已被其他管理員處理');

    // 取得 respondent + survey title 用於通知
    const respRows = await this.db
      .select({ respondentId: surveyResponses.respondentId, surveyId: surveyResponses.surveyId })
      .from(surveyResponses)
      .where(eq(surveyResponses.id, appeal.responseId))
      .limit(1);
    const surveyTitleRows = respRows[0]
      ? await this.db
          .select({ title: surveys.title })
          .from(surveys)
          .where(eq(surveys.id, respRows[0].surveyId))
          .limit(1)
      : [];

    if (respRows[0]) {
      await this.notifications.create({
        userId: respRows[0].respondentId,
        type: 'system',
        title: `申訴駁回：「${maskIdentifiers(surveyTitleRows[0]?.title ?? '填答紀錄')}」`,
        body: `管理員審核結果：${safeNote}`,
        metadata: { appealId },
      }).catch(() => this.logger.warn(`申訴駁回通知失敗 appealId=${appealId}`));
    }

    return { message: '申訴已駁回', appealId };
  }

  // ─── helpers ─────────────────────────────────────────────────────────────

  private async loadAppealForResolve(appealId: string) {
    const rows = await this.db
      .select()
      .from(responseAppeals)
      .where(eq(responseAppeals.id, appealId))
      .limit(1);
    const appeal = rows[0];
    if (!appeal) throw new NotFoundException('申訴不存在');
    if (appeal.status !== 'pending') {
      throw new BadRequestException('此申訴已被處理過');
    }
    return appeal;
  }

}
