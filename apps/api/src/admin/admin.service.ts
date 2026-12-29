import { auditHistory } from '../responses/audit-history';
import { ReputationService } from '../responses/reputation.service';
import { publishContract } from '../surveys/publish-contract';
import { legacyEvidence } from '../db/preview-rewards';
import { WorkQueue } from '../db/work-queue';
import { reviewContext } from '../responses/review-context';
import { releaseQuota } from '../responses/quota';
import { rewardEligible } from '../wallet/reward-eligibility';
import { BadRequestException, Injectable, Inject, NotFoundException, Logger, ConflictException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { eq, and, desc, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { maskIdentifiers } from '../common/pii';
import { DB } from '../db';
import type { AppDb } from '../db';
import { surveys, surveyResponses, users, transactions, mutualPairs, surveyLotteryResults } from '../db/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { WalletService } from '../wallet/wallet.service';
import { SuspiciousAnalyzerService } from './suspicious-analyzer.service';
import { QualityAuditService } from '../responses/quality-audit.service';
import { verifyLotteryAuditProof } from '../surveys/survey-lottery.service';
import { RedisLockService } from '../common/redis/redis-lock.service';

export function lotteryObligationPriority(item: {
  recipientStatus: string;
  isOverdue: boolean;
  platformVerifiedAt: Date | null;
}): number {
  if (item.recipientStatus === 'issue_reported') return 0;
  if (item.isOverdue) return 1;
  if (!item.platformVerifiedAt) return 2;
  return 3;
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly notifications: NotificationsService,
    private readonly wallet: WalletService,
    private readonly suspiciousAnalyzer: SuspiciousAnalyzerService,
    private readonly qualityAudit: QualityAuditService,
    @Optional() private readonly lock?: RedisLockService,
    @Optional() private readonly jobs?: WorkQueue,
  ) {}

  // ─── 問卷管理 ────────────────────────────────────────────────────────────────

  async getLotteryObligations() {
    const rows = await this.db
      .select({
        id: surveyLotteryResults.id,
        surveyId: surveys.id,
        surveyTitle: surveys.title,
        surveyorId: surveys.surveyorId,
        respondentId: surveyLotteryResults.respondentId,
        prize: surveyLotteryResults.prize,
        fulfillmentStatus: surveyLotteryResults.fulfillmentStatus,
        fulfillmentNote: surveyLotteryResults.fulfillmentNote,
        fulfilledAt: surveyLotteryResults.fulfilledAt,
        fulfillmentNotifiedAt: surveyLotteryResults.fulfillmentNotifiedAt,
        platformVerifiedAt: surveyLotteryResults.platformVerifiedAt,
        platformNote: surveyLotteryResults.platformNote,
        platformVerifiedNotifiedAt: surveyLotteryResults.platformVerifiedNotifiedAt,
        platformIntervenedAt: surveyLotteryResults.platformIntervenedAt,
        platformInterventionNote: surveyLotteryResults.platformInterventionNote,
        platformInterventionNotifiedAt: surveyLotteryResults.platformInterventionNotifiedAt,
        platformInterventionHistory: surveyLotteryResults.platformInterventionHistory,
        recipientStatus: surveyLotteryResults.recipientStatus,
        recipientConfirmedAt: surveyLotteryResults.recipientConfirmedAt,
        recipientConfirmedNotifiedAt: surveyLotteryResults.recipientConfirmedNotifiedAt,
        recipientIssueNote: surveyLotteryResults.recipientIssueNote,
        recipientIssueReportedAt: surveyLotteryResults.recipientIssueReportedAt,
        recipientIssueNotifiedAt: surveyLotteryResults.recipientIssueNotifiedAt,
        drawNotifiedAt: surveyLotteryResults.drawNotifiedAt,
        drawnAt: surveys.lotteryDrawnAt,
        drawSeed: surveys.lotteryDrawSeed,
        eligibleDigest: surveys.lotteryEligibleDigest,
        winnerCount: surveys.lotteryWinnerCount,
        lotteryTermsAcceptedAt: surveys.lotteryTermsAcceptedAt,
        creatorObligationNotifiedAt: surveys.lotteryObligationNotifiedAt,
      })
      .from(surveyLotteryResults)
      .innerJoin(surveys, eq(surveyLotteryResults.surveyId, surveys.id))
      .where(eq(surveyLotteryResults.isWinner, true))
      .orderBy(desc(surveys.lotteryDrawnAt));

    const surveyIds = [...new Set(rows.map((row) => row.surveyId))];
    const auditRows = surveyIds.length === 0
      ? []
      : await this.db
        .select({
          surveyId: surveyLotteryResults.surveyId,
          responseId: surveyLotteryResults.responseId,
          isWinner: surveyLotteryResults.isWinner,
        })
        .from(surveyLotteryResults)
        .where(inArray(surveyLotteryResults.surveyId, surveyIds));
    const auditRowsBySurvey = new Map<string, Array<{ responseId: string; isWinner: boolean }>>();
    for (const auditRow of auditRows) {
      const entries = auditRowsBySurvey.get(auditRow.surveyId) ?? [];
      entries.push(auditRow);
      auditRowsBySurvey.set(auditRow.surveyId, entries);
    }
    const now = Date.now();
    return rows.map((row) => ({
      ...row,
      drawAuditVerified: row.drawSeed && row.eligibleDigest
        ? verifyLotteryAuditProof(auditRowsBySurvey.get(row.surveyId) ?? [], row.drawSeed, row.eligibleDigest, row.winnerCount ?? 1)
        : null,
      fulfillmentDueAt: row.drawnAt ? new Date(row.drawnAt.getTime() + 7 * 24 * 60 * 60_000) : null,
      isOverdue:
        !!row.drawnAt &&
        !row.platformVerifiedAt &&
        now > row.drawnAt.getTime() + 7 * 24 * 60 * 60_000,
    })).sort((a, b) => (
      lotteryObligationPriority(a) - lotteryObligationPriority(b)
      || (b.drawnAt?.getTime() ?? 0) - (a.drawnAt?.getTime() ?? 0)
    ));
  }

  async verifyLotteryFulfillment(resultId: string, adminId: string, note?: string) {
    const [result] = await this.db
      .select({
        id: surveyLotteryResults.id,
        surveyId: surveyLotteryResults.surveyId,
        surveyorId: surveys.surveyorId,
        respondentId: surveyLotteryResults.respondentId,
        title: surveys.title,
        prize: surveyLotteryResults.prize,
        isWinner: surveyLotteryResults.isWinner,
        fulfillmentStatus: surveyLotteryResults.fulfillmentStatus,
        recipientStatus: surveyLotteryResults.recipientStatus,
      })
      .from(surveyLotteryResults)
      .innerJoin(surveys, eq(surveyLotteryResults.surveyId, surveys.id))
      .where(eq(surveyLotteryResults.id, resultId))
      .limit(1);

    if (!result || !result.isWinner) throw new NotFoundException('查無中獎履約紀錄');
    if (result.fulfillmentStatus === 'verified') throw new ConflictException('此履約案件已完成平台核驗');
    if (result.fulfillmentStatus !== 'notified') throw new NotFoundException('建立者尚未送出兌獎說明');
    if (result.recipientStatus !== 'received') throw new NotFoundException('中獎者尚未確認收到獎品');

    const verifiedAt = new Date();
    const claimed = await this.db
      .update(surveyLotteryResults)
      .set({
        fulfillmentStatus: 'verified',
        platformVerifiedAt: verifiedAt,
        platformVerifiedBy: adminId,
        platformNote: note?.trim().slice(0, 500) || null,
        platformVerifiedNotifiedAt: null,
      })
      .where(and(
        eq(surveyLotteryResults.id, resultId),
        eq(surveyLotteryResults.fulfillmentStatus, 'notified'),
        isNull(surveyLotteryResults.platformVerifiedAt),
      ))
      .returning({ id: surveyLotteryResults.id });
    if (claimed.length === 0) throw new ConflictException('此履約案件已完成平台核驗');

    await this.retryPendingLotteryVerificationNotifications(resultId);

    return { id: resultId, platformVerifiedAt: verifiedAt };
  }

  @Cron('*/5 * * * *')
  async retryPendingLotteryVerificationNotificationsCron(): Promise<void> {
    await this.runCronWithLock('verification-notifications', () => this.retryPendingLotteryVerificationNotifications());
  }

  async retryPendingLotteryVerificationNotifications(resultId?: string): Promise<void> {
    const pending = await this.db
      .select({
        id: surveyLotteryResults.id,
        surveyId: surveyLotteryResults.surveyId,
        surveyorId: surveys.surveyorId,
        respondentId: surveyLotteryResults.respondentId,
        title: surveys.title,
        prize: surveyLotteryResults.prize,
      })
      .from(surveyLotteryResults)
      .innerJoin(surveys, eq(surveyLotteryResults.surveyId, surveys.id))
      .where(and(
        isNotNull(surveyLotteryResults.platformVerifiedAt),
        isNull(surveyLotteryResults.platformVerifiedNotifiedAt),
        resultId ? eq(surveyLotteryResults.id, resultId) : undefined,
      ));

    for (const row of pending) {
      try {
        await this.notifications.create({
          userId: row.respondentId,
          type: 'system',
          title: `「${row.title}」獎品履約已由平台核驗`,
          body: `您抽中的「${row.prize}」已完成平台履約核驗。若實際未收到獎品，請聯絡平台客服。`,
          metadata: { surveyId: row.surveyId, lottery: true, platformVerified: true },
        });
        await this.notifications.create({
          userId: row.surveyorId,
          type: 'system',
          title: `「${row.title}」抽獎履約已核驗`,
          body: '平台已完成一筆中獎者履約核驗，感謝您履行抽獎回饋義務。',
          metadata: { surveyId: row.surveyId, lottery: true, platformVerified: true },
        });
        await this.db
          .update(surveyLotteryResults)
          .set({ platformVerifiedNotifiedAt: new Date() })
          .where(and(
            eq(surveyLotteryResults.id, row.id),
            isNull(surveyLotteryResults.platformVerifiedNotifiedAt),
          ));
      } catch {
        this.logger.warn(`Lottery platform verification notification retry pending: result=${row.id}`);
      }
    }
  }

  async interveneLotteryIssue(resultId: string, adminId: string, note: string) {
    const platformInterventionNote = note.trim();
    if (platformInterventionNote.length < 5 || platformInterventionNote.length > 500) {
      throw new BadRequestException('平台介入說明需為 5 至 500 字');
    }
    const [result] = await this.db
      .select({
        id: surveyLotteryResults.id,
        surveyId: surveyLotteryResults.surveyId,
        surveyorId: surveys.surveyorId,
        respondentId: surveyLotteryResults.respondentId,
        title: surveys.title,
        prize: surveyLotteryResults.prize,
        isWinner: surveyLotteryResults.isWinner,
        recipientStatus: surveyLotteryResults.recipientStatus,
        drawnAt: surveys.lotteryDrawnAt,
        platformVerifiedAt: surveyLotteryResults.platformVerifiedAt,
        platformIntervenedAt: surveyLotteryResults.platformIntervenedAt,
        platformInterventionNotifiedAt: surveyLotteryResults.platformInterventionNotifiedAt,
      })
      .from(surveyLotteryResults)
      .innerJoin(surveys, eq(surveyLotteryResults.surveyId, surveys.id))
      .where(eq(surveyLotteryResults.id, resultId))
      .limit(1);

    if (!result || !result.isWinner) throw new NotFoundException('查無中獎履約紀錄');
    const isOverdue = !!result.drawnAt
      && !result.platformVerifiedAt
      && Date.now() > result.drawnAt.getTime() + 7 * 24 * 60 * 60_000;
    if (result.recipientStatus !== 'issue_reported' && !isOverdue) {
      throw new NotFoundException('中獎者尚未回報問題且履約期限尚未逾期');
    }
    if (result.platformIntervenedAt && !result.platformInterventionNotifiedAt) {
      await this.retryPendingLotteryInterventionNotifications(resultId);
      const [pending] = await this.db
        .select({ platformInterventionNotifiedAt: surveyLotteryResults.platformInterventionNotifiedAt })
        .from(surveyLotteryResults)
        .where(eq(surveyLotteryResults.id, resultId))
        .limit(1);
      if (!pending?.platformInterventionNotifiedAt) {
        throw new ConflictException('前次平台介入通知仍待補送，請稍後再新增處理紀錄');
      }
    }

    const platformIntervenedAt = new Date();
    const intervention = {
      intervenedAt: platformIntervenedAt.toISOString(),
      adminId,
      reason: result.recipientStatus === 'issue_reported' ? 'winner_issue' : 'fulfillment_overdue',
      note: platformInterventionNote,
    };
    const claimed = await this.db
      .update(surveyLotteryResults)
      .set({
        platformIntervenedAt,
        platformIntervenedBy: adminId,
        platformInterventionNote,
        platformInterventionNotifiedAt: null,
        platformInterventionHistory: sql`${surveyLotteryResults.platformInterventionHistory} || ${JSON.stringify([intervention])}::jsonb`,
      })
      .where(and(
        eq(surveyLotteryResults.id, resultId),
        result.platformIntervenedAt
          ? eq(surveyLotteryResults.platformIntervenedAt, result.platformIntervenedAt)
          : isNull(surveyLotteryResults.platformIntervenedAt),
        result.platformInterventionNotifiedAt
          ? eq(surveyLotteryResults.platformInterventionNotifiedAt, result.platformInterventionNotifiedAt)
          : isNull(surveyLotteryResults.platformInterventionNotifiedAt),
      ))
      .returning({ id: surveyLotteryResults.id });
    if (claimed.length === 0) throw new ConflictException('案件已有新的平台介入紀錄，請重新整理後再試');

    await this.retryPendingLotteryInterventionNotifications(resultId);

    return { id: resultId, platformIntervenedAt, platformInterventionNote, intervention };
  }

  @Cron('*/5 * * * *')
  async retryPendingLotteryInterventionNotificationsCron(): Promise<void> {
    await this.runCronWithLock('intervention-notifications', () => this.retryPendingLotteryInterventionNotifications());
  }

  async retryPendingLotteryInterventionNotifications(resultId?: string): Promise<void> {
    const pending = await this.db
      .select({
        id: surveyLotteryResults.id,
        surveyId: surveyLotteryResults.surveyId,
        surveyorId: surveys.surveyorId,
        respondentId: surveyLotteryResults.respondentId,
        title: surveys.title,
        prize: surveyLotteryResults.prize,
        recipientStatus: surveyLotteryResults.recipientStatus,
        platformInterventionNote: surveyLotteryResults.platformInterventionNote,
        platformInterventionHistory: surveyLotteryResults.platformInterventionHistory,
      })
      .from(surveyLotteryResults)
      .innerJoin(surveys, eq(surveyLotteryResults.surveyId, surveys.id))
      .where(and(
        isNotNull(surveyLotteryResults.platformIntervenedAt),
        isNull(surveyLotteryResults.platformInterventionNotifiedAt),
        resultId ? eq(surveyLotteryResults.id, resultId) : undefined,
      ));

    for (const row of pending) {
      if (!row.platformInterventionNote) continue;
      const latestIntervention = row.platformInterventionHistory[row.platformInterventionHistory.length - 1];
      const reason = latestIntervention?.reason === 'fulfillment_overdue'
        ? '案件已超過履約期限'
        : row.recipientStatus === 'issue_reported'
        ? '中獎者回報獎品問題'
        : '案件已超過履約期限';
      try {
        await this.notifications.create({
          userId: row.respondentId,
          type: 'system',
          title: `平台已介入「${row.title}」獎品問題`,
          body: `平台已針對您抽中「${row.prize}」的履約案件開始協助處理：\n${row.platformInterventionNote}`,
          metadata: { surveyId: row.surveyId, lottery: true, platformIntervened: true },
        });
        await this.notifications.create({
          userId: row.surveyorId,
          type: 'system',
          title: `平台已介入「${row.title}」抽獎履約問題`,
          body: `${reason}，平台處理說明：\n${row.platformInterventionNote}\n請儘速完成交付並請中獎者確認收到。`,
          metadata: { surveyId: row.surveyId, lottery: true, platformIntervened: true },
        });
        await this.db
          .update(surveyLotteryResults)
          .set({ platformInterventionNotifiedAt: new Date() })
          .where(and(
            eq(surveyLotteryResults.id, row.id),
            isNull(surveyLotteryResults.platformInterventionNotifiedAt),
          ));
      } catch {
        this.logger.warn(`Lottery platform intervention notification retry pending: result=${row.id}`);
      }
    }
  }

  async getPendingSurveys() {
    const rows = await this.db
      .select({
        id: surveys.id,
        title: surveys.title,
        description: surveys.description,
        surveyorId: surveys.surveyorId,
        rewardPoints: surveys.rewardPoints,
        targetCount: surveys.targetCount,
        createdAt: surveys.createdAt,
        updatedAt: surveys.updatedAt,
      })
      .from(surveys)
      .where(eq(surveys.status, 'pending_review'))
      .orderBy(surveys.updatedAt);

    return rows;
  }

  private async runCronWithLock(key: string, fn: () => Promise<void>): Promise<void> {
    if (this.lock) {
      await this.lock.withLock(`qw:lock:admin-lottery:${key}`, 290_000, fn);
      return;
    }
    await fn();
  }

  async getAllSurveys(status?: string) {
    const condition = status
      ? eq(surveys.status, status as any)
      : undefined;

    return this.db
      .select({
        id: surveys.id,
        title: surveys.title,
        status: surveys.status,
        surveyorId: surveys.surveyorId,
        completedCount: surveys.completedCount,
        targetCount: surveys.targetCount,
        aiScore: surveys.aiScore,
        createdAt: surveys.createdAt,
      })
      .from(surveys)
      .where(condition)
      .orderBy(desc(surveys.createdAt))
      .limit(100);
  }

  async approveSurvey(surveyId: string) {
    const survey = await this.db.transaction(async tx => {
      const [current] = await tx.select().from(surveys).where(eq(surveys.id, surveyId)).for('update');
      if (!current) throw new NotFoundException('問卷不存在');
      if (current.status !== 'pending_review') throw new ConflictException('只有待審問卷可核准上架');
      await publishContract(tx, current, this.wallet);
      return current;
    });

    await this.notifications.create({
      userId: survey.surveyorId,
      type: 'survey_approved',
      title: `問卷「${survey.title}」已由管理員核准上架`,
      body: '您的問卷已通過人工審核，受試者現在可以填答。',
      metadata: { surveyId },
    });

    return { message: '問卷已核准上架', surveyId };
  }

  async rejectSurvey(surveyId: string, reason: string) {
    const rows = await this.db
      .select({ id: surveys.id, title: surveys.title, surveyorId: surveys.surveyorId })
      .from(surveys)
      .where(eq(surveys.id, surveyId))
      .limit(1);

    const survey = rows[0];
    if (!survey) throw new NotFoundException('問卷不存在');

    const [changed] = await this.db.update(surveys)
      .set({ status: 'rejected', aiRejectReason: reason, updatedAt: new Date() })
      .where(and(eq(surveys.id, surveyId), eq(surveys.status, 'pending_review'))).returning({id:surveys.id});
    if (!changed) throw new ConflictException('只有待審問卷可退回');

    await this.notifications.create({
      userId: survey.surveyorId,
      type: 'survey_rejected',
      title: `問卷「${survey.title}」審核未通過`,
      body: `退回原因：${reason}`,
      metadata: { surveyId },
    });

    return { message: '問卷已退回', surveyId };
  }

  async closeSurvey(surveyId: string) {
    const rows = await this.db
      .select({
        id: surveys.id,
        surveyorId: surveys.surveyorId,
        completedCount: surveys.completedCount,
      })
      .from(surveys)
      .where(eq(surveys.id, surveyId))
      .limit(1);

    const survey = rows[0];
    if (!survey) throw new NotFoundException('問卷不存在');

    const [closed] = await this.db.update(surveys)
      .set({ status: 'closed', updatedAt: new Date() })
      .where(and(eq(surveys.id, surveyId), inArray(surveys.status, ['published', 'paused'])))
      .returning({ completedCount: surveys.completedCount });
    if (!closed) throw new ConflictException('問卷已結案或尚未發布');

    // 退回未用預算（fire-and-forget）
    this.wallet
      .unlockSurveyBudget(survey.surveyorId, surveyId, closed.completedCount)
      .catch(() => this.logger.error(`問卷關閉退款失敗 surveyId=${surveyId}`));

    return { message: '問卷已強制關閉', surveyId };
  }

  // ─── 提領管理 ─────────────────────────────────────────────────────────────

  async getPendingWithdrawals() {
    return this.wallet.getPendingWithdrawals();
  }

  async approveWithdrawal(transactionId: string, adminId: string, ip: string) {
    await this.wallet.approveWithdrawal(transactionId, adminId, ip);
    return { message: '提領已核准', transactionId };
  }

  async rejectWithdrawal(transactionId: string, reason: string, adminId: string, ip: string) {
    await this.wallet.rejectWithdrawal(transactionId, reason, adminId, ip);
    return { message: '提領已拒絕，款項已退回', transactionId };
  }

  // ─── 可疑填答管理 ────────────────────────────────────────────────────────────

  async getLegacyChecks() {
    if (!this.jobs?.enabled) return [];
    return (await this.db.execute(sql`SELECT right(response_id::text, 8) AS reference,
      amount, evidence, right(receipt_id::text, 8) AS receipt
      FROM preview_reward_checks ORDER BY response_id`)).rows;
  }

  async recordHold(id: string, admin: string, input: { step: 1 | 2; amount: number; evidence: string }) {
    if (!this.jobs?.enabled) throw new ConflictException('未啟用歷史核對');
    return this.db.transaction(async tx => {
      const check = await tx.execute(sql`SELECT c.response_id FROM preview_reward_checks c
        JOIN survey_responses r ON c.response_id=r.id JOIN surveys s ON r.survey_id=s.id
        WHERE c.response_id=${id} AND c.evidence<>'linked' AND c.receipt_id IS NULL
          AND c.evidence=${input.evidence} AND c.amount=${input.amount} AND c.amount=s.reward_points
          AND NOT EXISTS (SELECT FROM transactions WHERE related_response_id=r.id
            AND type='reward_in' AND status='success') FOR UPDATE OF c,r`);
      if (!check.rows.length) throw new ConflictException('核對資料已變更，請重新整理');
      const result = await tx.execute(sql`INSERT INTO preview_hold_reviews(response_id,reviewer,step,evidence,amount)
        SELECT ${id}::uuid,${admin}::uuid,${input.step}::smallint,${input.evidence},${input.amount}::int
        WHERE ${input.step}::int=1 OR EXISTS (SELECT FROM preview_hold_reviews WHERE response_id=${id}
          AND step=1 AND amount=${input.amount} AND evidence=${input.evidence})
        ON CONFLICT DO NOTHING RETURNING step`);
      if (!result.rows.length) throw new ConflictException('核對進度已變更，請重新整理');
      return { message: '已記錄核對進度，問幣仍暫停補發' };
    });
  }

  async getRewardBacklog() {
    const rows = await this.db.select({
      id: surveyResponses.id, surveyTitle: surveys.title, amount: surveys.rewardPoints,
      submittedAt: surveyResponses.submittedAt, status: transactions.status,
      evidence: this.jobs?.enabled ? legacyEvidence : sql<null>`null`,
      review: this.jobs?.enabled ? sql<{ step: number; at: string } | null>`(
        SELECT json_build_object('step',step,'at',recorded_at) FROM preview_hold_reviews
        WHERE response_id=${surveyResponses.id} ORDER BY step DESC LIMIT 1)` : sql<null>`null`,
      scheduled: this.jobs?.enabled
        ? sql<boolean>`EXISTS (SELECT 1 FROM recovery_jobs WHERE kind='reward'
            AND ref=${surveyResponses.id}::text AND state IN ('ready','running'))`
        : sql<boolean>`false`,
    }).from(surveyResponses)
      .innerJoin(surveys, eq(surveys.id, surveyResponses.surveyId))
      .leftJoin(transactions, and(eq(transactions.relatedResponseId, surveyResponses.id), eq(transactions.type, 'reward_in')))
      .where(and(rewardEligible, or(isNull(transactions.id), inArray(transactions.status, ['pending', 'failed']))))
      .orderBy(surveyResponses.submittedAt).limit(100);
    return rows.map(row => ({ ...row, surveyTitle: maskIdentifiers(row.surveyTitle) }));
  }

  async retryReward(responseId: string, adminId: string) {
    const [reward] = await this.db.select({
      evidence: this.jobs?.enabled ? legacyEvidence : sql<null>`null`,
      surveyId: surveys.id, surveyorId: surveys.surveyorId, respondentId: surveyResponses.respondentId,
      rewardAmount: surveys.rewardPoints,
    }).from(surveyResponses).innerJoin(surveys, eq(surveys.id, surveyResponses.surveyId))
      .where(and(eq(surveyResponses.id, responseId), rewardEligible));
    if (!reward) throw new ConflictException('找不到符合補發條件的填答');
    if (reward.evidence && reward.evidence !== 'linked') {
      throw new ConflictException('歷史獎勵缺少可核實的入帳證據，已暫停補發');
    }
    const result = await this.wallet.issueReward({ ...reward, responseId, retryBy: adminId });
    if (result.status === 'pending') throw new ConflictException('問幣尚未入帳，請核對發卷方可用餘額後重試');
    return { message: result.status === 'duplicate' ? '問幣已入帳，未重複發放' : '問幣已補發' };
  }

  async getSuspiciousResponses(minScore = 60) {
    const stalled = sql<boolean>`(${surveyResponses.status} = 'submitted'
      AND ${surveyResponses.qualityScore} IS NULL
      AND NOT COALESCE(${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb, false)
      AND ${surveyResponses.submittedAt} < NOW() - interval '2 minutes')`;
    const rows = await this.db
      .select({
        id: surveyResponses.id,
        stalled,
        auditState: this.jobs?.enabled
          ? sql<string | null>`(SELECT CASE WHEN state='ready' AND attempts > 0 THEN 'retry' ELSE state END
              FROM recovery_jobs WHERE kind='audit' AND ref=${surveyResponses.id}::text)`
          : sql<string | null>`null`,
        qualityBreakdown: surveyResponses.qualityBreakdown,
        qualityScore: surveyResponses.qualityScore,
        surveyId: surveyResponses.surveyId,
        surveyType: surveys.type,
        surveyTitle: surveys.title,
        status: surveyResponses.status,
        antiCheatScore: sql<number>`COALESCE(${surveyResponses.antiCheatScore}, 0)::int`,
        suspiciousFlags: sql<string[]>`COALESCE(${surveyResponses.suspiciousFlags}, '[]'::jsonb)`,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
        submittedAt: surveyResponses.submittedAt,
      })
      .from(surveyResponses)
      .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
      .where(or(
        stalled,
        gte(surveyResponses.antiCheatScore, minScore),
        eq(surveyResponses.status, 'pending_review'),
      ))
      .orderBy(desc(sql`${surveyResponses.status} = 'pending_review'`), desc(stalled),
        desc(surveyResponses.antiCheatScore), surveyResponses.submittedAt)
      .limit(100);

    return rows.map(({ qualityBreakdown, suspiciousFlags, ...row }) => ({
      ...row,
      surveyTitle: maskIdentifiers(row.surveyTitle),
      ...reviewContext(qualityBreakdown, suspiciousFlags),
    }));
  }

  async rejectResponse(responseId: string, reason?: string, pendingOnly = false) {
    let notifyId: string | undefined;
    const note = reason?.trim() && '人工複核：' + maskIdentifiers(reason.trim());
    const closed = await this.db.transaction(async tx => {
      const [response] = await tx.select({
        status: surveyResponses.status, surveyId: surveyResponses.surveyId,
        respondentId: surveyResponses.respondentId,
        approved: sql<boolean>`${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb`,
      }).from(surveyResponses).where(eq(surveyResponses.id, responseId)).for('update');
      if (!response) throw new NotFoundException('填答不存在');
      if (pendingOnly && response.status !== 'pending_review') throw new ConflictException('已完成複核');
      if (response.status === 'rejected') throw new ConflictException('此填答已由其他管理員退件');
      if (['submitted', 'rewarded'].includes(response.status)) {
        const [paid] = await tx.select({ id: transactions.id }).from(transactions)
          .where(and(eq(transactions.relatedResponseId, responseId), eq(transactions.type, 'reward_in'),
            eq(transactions.status, 'success'))).limit(1);
        if (paid) throw new ConflictException('獎勵已入帳，需先處理款項追回後才能拒絕填答');
      }
      if (response.approved || !['pending_review', 'submitted'].includes(response.status)) {
        throw new ConflictException('此填答已完成複核或不在可退件狀態');
      }
      notifyId = response.respondentId;
      await tx.update(surveyResponses).set({
        status: 'rejected',
        qualityBreakdown: sql`coalesce(${surveyResponses.qualityBreakdown}, '{}'::jsonb) || '{"manuallyApproved":false}'::jsonb`,
        suspiciousFlags: note
          ? sql`COALESCE(${surveyResponses.suspiciousFlags}, '[]'::jsonb) || ${JSON.stringify([note])}::jsonb`
          : undefined,
      }).where(eq(surveyResponses.id, responseId));
      await ReputationService.recordRejection(tx,response.respondentId,responseId);
      if (!['submitted', 'rewarded'].includes(response.status)) return;
      const [updated] = await tx.update(surveys).set(releaseQuota)
        .where(and(eq(surveys.id, response.surveyId), isNull(surveys.lotteryDrawnAt)))
        .returning({ id: surveys.id, status: surveys.status, count: surveys.completedCount,
          owner: surveys.surveyorId, mode: surveys.rewardMode });
      if (!updated) throw new ConflictException('抽獎已完成，無法改寫參與名單；請改走平台履約介入流程');
      return updated;
    });
    if (notifyId && note) {
      await this.notifications.create({
        userId: notifyId, type: 'system', title: '填答未通過人工複核',
        body: note + '。如有疑問，可到填答紀錄申訴。', metadata: { responseId },
      }).catch(() => this.logger.warn(`退件通知失敗 responseId=${responseId}`));
    }
    if (closed?.status === 'closed' && closed.mode === 'fixed') {
      await this.wallet.unlockSurveyBudget(closed.owner, closed.id, closed.count);
    }

    return { message: '填答已標記為拒絕', responseId };
  }

  async reAuditResponse(responseId: string) {
    const rows = await this.db
      .select({
        id: surveyResponses.id,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
      })
      .from(surveyResponses)
      .where(eq(surveyResponses.id, responseId))
      .limit(1);
    const r = rows[0];
    if (!r) throw new NotFoundException('填答不存在');

    const breakdown = await this.qualityAudit.audit(r.id, {
      fillDurationSeconds: r.fillDurationSeconds,
    });

    // 寫回 DB
    await this.db
      .update(surveyResponses)
      .set({
        qualityScore: breakdown.finalScore,
        qualityBreakdown: auditHistory(breakdown),
      })
      .where(eq(surveyResponses.id, r.id));

    return {
      message: '重新審核完成',
      responseId: r.id,
      breakdown,
    };
  }

  // ─── AI 分析可疑填答 ────────────────────────────────────────────────────────

  async analyzeSuspiciousResponse(responseId: string) {
    // 取 response + 對應 survey title
    const rows = await this.db
      .select({
        id: surveyResponses.id,
        antiCheatScore: surveyResponses.antiCheatScore,
        suspiciousFlags: surveyResponses.suspiciousFlags,
        qualityBreakdown: surveyResponses.qualityBreakdown,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
        startedAt: surveyResponses.startedAt,
        submittedAt: surveyResponses.submittedAt,
        surveyTitle: surveys.title,
        targetCount: surveys.targetCount,
        rewardPoints: surveys.rewardPoints,
      })
      .from(surveyResponses)
      .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
      .where(eq(surveyResponses.id, responseId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new NotFoundException('填答紀錄不存在');
    }

    const context = reviewContext(row.qualityBreakdown, row.suspiciousFlags);
    return this.suspiciousAnalyzer.analyze({
      surveyTitle: row.surveyTitle,
      rewardPoints: row.rewardPoints,
      antiCheatScore: row.antiCheatScore ?? 0,
      suspiciousFlags: context.suspiciousFlags,
      behaviorScore: context.behaviorScore,
      attentionCheck: context.attentionCheck,
      fillDurationSeconds: row.fillDurationSeconds,
    });
  }

  // ─── 平台統計 ────────────────────────────────────────────────────────────────

  async getPlatformStats() {
    const [allUsers, allSurveys, allResponses, revenueRows, thisMonthRevenueRows, allMutual] =
      await Promise.all([
        this.db.select({ id: users.id, role: users.role }).from(users),
        this.db.select({ id: surveys.id, status: surveys.status }).from(surveys),
        this.db
          .select({ id: surveyResponses.id, status: surveyResponses.status, antiCheatScore: surveyResponses.antiCheatScore })
          .from(surveyResponses),
        // 累計平台手續費收入
        this.db
          .select({ total: sql<number>`COALESCE(SUM(amount), 0)::int` })
          .from(transactions)
          .where(and(eq(transactions.type, 'platform_fee'), eq(transactions.status, 'success'))),
        // 本月平台手續費收入
        this.db
          .select({ total: sql<number>`COALESCE(SUM(amount), 0)::int` })
          .from(transactions)
          .where(
            and(
              eq(transactions.type, 'platform_fee'),
              eq(transactions.status, 'success'),
              sql`completed_at >= date_trunc('month', NOW())`,
            ),
          ),
        this.db.select({ id: mutualPairs.id, status: mutualPairs.status }).from(mutualPairs),
      ]);

    const surveyorCount = allUsers.filter((u) => u.role === 'surveyor').length;
    const respondentCount = allUsers.filter((u) => u.role === 'respondent').length;

    const surveyCounts = allSurveys.reduce<Record<string, number>>((acc, s) => {
      acc[s.status] = (acc[s.status] ?? 0) + 1;
      return acc;
    }, {});

    const suspiciousResponses = allResponses.filter(
      (r) => r.antiCheatScore !== null && r.antiCheatScore >= 60,
    ).length;

    const mutualCounts = allMutual.reduce<Record<string, number>>((acc, p) => {
      acc[p.status] = (acc[p.status] ?? 0) + 1;
      return acc;
    }, {});

    return {
      totalUsers: allUsers.length,
      totalSurveyors: surveyorCount,
      totalRespondents: respondentCount,
      surveyCounts,
      totalResponses: allResponses.length,
      suspiciousResponses,
      platformRevenue: Number(revenueRows[0]?.total ?? 0),
      platformRevenueThisMonth: Number(thisMonthRevenueRows[0]?.total ?? 0),
      mutualCounts,
      mutualTotal: allMutual.length,
    };
  }

  // ─── Phase B 互惠：admin 看全部 pair 並可手動取消 ────────────────────────

  async listAllMutualPairs(statusFilter?: string) {
    const rows = await this.db
      .select()
      .from(mutualPairs)
      .orderBy(desc(mutualPairs.createdAt));

    const filtered = statusFilter
      ? rows.filter((r) => r.status === statusFilter)
      : rows;

    // 撈 user displayName + survey title
    const userIds = new Set<string>();
    const surveyIds = new Set<string>();
    for (const r of filtered) {
      userIds.add(r.aUserId);
      surveyIds.add(r.aSurveyId);
      if (r.bUserId) userIds.add(r.bUserId);
      if (r.bSurveyId) surveyIds.add(r.bSurveyId);
    }

    const userRows = userIds.size
      ? await this.db
          .select({ id: users.id, displayName: users.displayName, email: users.email })
          .from(users)
      : [];
    const surveyRows = surveyIds.size
      ? await this.db
          .select({ id: surveys.id, title: surveys.title, category: surveys.category })
          .from(surveys)
      : [];

    const userById = new Map(userRows.map((u) => [u.id, u]));
    const surveyById = new Map(surveyRows.map((s) => [s.id, s]));

    return filtered.map((r) => ({
      id: r.id,
      status: r.status,
      a: {
        userId: r.aUserId,
        displayName: userById.get(r.aUserId)?.displayName ?? '(unknown)',
        email: userById.get(r.aUserId)?.email ?? '',
        surveyId: r.aSurveyId,
        surveyTitle: surveyById.get(r.aSurveyId)?.title ?? '(unknown)',
        category: surveyById.get(r.aSurveyId)?.category ?? null,
        filledAt: r.aFilledAt,
      },
      b: r.bUserId
        ? {
            userId: r.bUserId,
            displayName: userById.get(r.bUserId)?.displayName ?? '(unknown)',
            email: userById.get(r.bUserId)?.email ?? '',
            surveyId: r.bSurveyId,
            surveyTitle: r.bSurveyId ? (surveyById.get(r.bSurveyId)?.title ?? '(unknown)') : null,
            category: r.bSurveyId ? (surveyById.get(r.bSurveyId)?.category ?? null) : null,
            filledAt: r.bFilledAt,
          }
        : null,
      matchedAt: r.matchedAt,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
  }

  async forceCancelMutualPair(pairId: string, reason: string, adminId: string): Promise<boolean> {
    // 取消與交卷、到期可能同時發生。只通知這次實際取消的配對成員。
    const [pair] = await this.db.update(mutualPairs)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(
        eq(mutualPairs.id, pairId),
        inArray(mutualPairs.status, ['waiting', 'matched', 'a_done', 'b_done']),
      ))
      .returning({ aUserId: mutualPairs.aUserId, bUserId: mutualPairs.bUserId });
    if (!pair) {
      const [existing] = await this.db.select({ id: mutualPairs.id }).from(mutualPairs)
        .where(eq(mutualPairs.id, pairId)).limit(1);
      if (!existing) throw new NotFoundException('配對不存在');
      return false;
    }

    this.logger.warn(`Admin force-cancelled mutual pair ${pairId} by ${adminId.slice(0, 8)}`);
    const safeReason = maskIdentifiers(reason);
    for (const userId of [pair.aUserId, pair.bUserId]) {
      if (!userId) continue;
      try {
        await this.notifications.create({
          userId,
          type: 'system',
          title: '互惠配對被取消 (admin)',
          body: `管理員手動取消配對：${safeReason}`,
          metadata: { pairId },
        });
      } catch {
        this.logger.error(`Failed to notify participant of cancelled mutual pair ${pairId}`);
      }
    }
    return true;
  }
}
