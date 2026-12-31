import { memberMode } from '../deployment/member-mode';
import { sanitizeProof } from './proof-image';
import { maskIdentifiers } from '../common/pii';
import { isBlankTextAnswer, redactExportAnswer } from '../responses/redact-export-answer';
import { respondentRules } from '../responses/editor-skip';
import { validateSubmission } from '../responses/validate-submission';
import { CryptoService, ENCRYPTED_ANSWER_PLACEHOLDER } from '../common/crypto.service';
import { respondentConfig } from '../surveys/respondent-config';
import {
  Injectable,
  Inject,
  Optional,
  Logger,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, eq, or, gt, lt, desc, inArray, ne, sql, exists, not, notExists, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB } from '../db';
import type { AppDb, DbExecutor } from '../db';
import {
  mutualPairs,
  surveys,
  surveyQuestions,
  surveyLogicRules,
  questionOptions,
  surveyResponses,
  responseAnswers,
  respondentProfiles,
  users,
} from '../db/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { QualityAuditService, type QualityBreakdown } from '../responses/quality-audit.service';
import { ReputationService } from '../responses/reputation.service';
import { SpinService } from '../spin/spin.service';
import { RedisLockService } from '../common/redis/redis-lock.service';

// 站內互填解鎖雙方答案，外部互填則需要雙方的截圖才能互評。
const needsProof = sql<boolean>`(coalesce(${surveys.externalUrl}, '') <> '')`;
// Keep manual selection, automatic matching, counters and the final locked check consistent.
const openSurvey = and(
  eq(surveys.status, 'published'), eq(surveys.type, 'mutual'),
  sql`(${surveys.expiresAt} is null or ${surveys.expiresAt} > now())`,
);
const eligibleOwner = sql`exists (
  select 1 from users u left join respondent_profiles rp on rp.user_id = u.id
  where u.id = ${surveys.surveyorId} and u.status = 'active'
    and (rp.suspended_until is null or rp.suspended_until <= now())
)`;
const availablePair = and(
  eq(mutualPairs.status, 'waiting'),
  openSurvey, eligibleOwner, eq(surveys.surveyorId, mutualPairs.aUserId),
);

const MUTUAL_TTL_MS = 72 * 60 * 60 * 1000; // 72 小時超時

// P3: cron 分散式鎖 — key 與 TTL（TTL 略小於各自 cron 間隔，holder 崩潰時下個 tick 能重取）
const MATCH_LOCK_KEY = 'qw:lock:mutual-match';
const MATCH_LOCK_TTL_MS = 25_000; // 間隔 30s
const EXPIRE_LOCK_KEY = 'qw:lock:mutual-expire';
const EXPIRE_LOCK_TTL_MS = 50_000; // 間隔 60s
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface MutualSide {
  userId: string;
  displayName: string;
  reputationScore: number | null; // 對方的信譽分（null = 對方還沒建 respondent_profile）
  surveyId: string;
  surveyTitle: string;
  filledAt: Date | null;
  responseId: string | null;
}

export interface MutualPairView {
  id: string;
  status: 'waiting' | 'matched' | 'a_done' | 'b_done' | 'both_done' | 'expired' | 'cancelled';
  matchedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  iAm: 'a' | 'b';
  // 我這邊（self）拋出去的 mutual survey + 我有沒有收到對方填答
  self: MutualSide;
  // 對手那邊（other）
  other: MutualSide | null;
  // 接下來我該做什麼
  nextAction:
    | 'wait_match'        // 還在配對池
    | 'fill_other'        // 配對成功，輪到我填對方
    | 'review_pending'
    | 'wait_other_fill'   // 我已填，等對方填
    | 'unlocked'          // 雙方都過，可看對方填答
    | 'expired_or_dead';  // 超時/取消
}

export interface MutualPoolItem {
  id: string;
  surveyId: string;
  surveyTitle: string;
  surveyDescription: string | null;
  category: string | null;
  external: boolean;
  estimatedMinutes: number | null;
  deadline: Date | null;
  owner: {
    userId: string;
    displayName: string;
    reputationScore: number | null;
  };
  createdAt: Date;
}

@Injectable()
export class MutualService {
  private readonly logger = new Logger(MutualService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly notifications: NotificationsService,
    private readonly qualityAudit: QualityAuditService,
    private readonly reputation: ReputationService,
    // @Optional — service-level 測試以 4 args 手動 new 時為 undefined（正式 DI 會注入）。
    @Optional() private readonly spin?: SpinService,
    // P3: 多實例下用分散式鎖避免 cron 重複執行。
    // @Optional — service-level 測試以 4 args 手動 new 時為 undefined → cron 直接執行（現狀）。
    @Optional() private readonly lock?: RedisLockService,
    @Optional() private readonly crypto?: CryptoService,
  ) {}

  // ─── 我的互惠統計（給用戶看自己的歷史） ───────────────────────────────────

  async getMyStats(userId: string): Promise<{
    total: number;
    byStatus: Record<string, number>;
    successRate: number; // % of terminal pairs that ended both_done
  }> {
    const rows = await this.db
      .select({ status: mutualPairs.status })
      .from(mutualPairs)
      .where(or(eq(mutualPairs.aUserId, userId), eq(mutualPairs.bUserId, userId)));

    const byStatus: Record<string, number> = {};
    for (const r of rows) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    }

    const terminal = (byStatus.both_done ?? 0) + (byStatus.expired ?? 0) + (byStatus.cancelled ?? 0);
    const successRate = terminal > 0
      ? Math.round(((byStatus.both_done ?? 0) / terminal) * 100)
      : 0;

    return { total: rows.length, byStatus, successRate };
  }

  // ─── 配對池狀態（給用戶看「等等就有對手」） ──────────────────────────────

  async getPoolStats(userId: string): Promise<{ waiting: number; myWaiting: number }> {
    const [row] = await this.db.select({
      waiting: sql<number>`count(*)::int`,
      mine: sql<number>`count(*) filter (where ${mutualPairs.aUserId} = ${userId})::int`,
    }).from(mutualPairs).innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId)).where(availablePair);
    return { waiting: Number(row.waiting), myWaiting: Number(row.mine) };
  }

  // 站內問卷每人僅能有一筆作答，退件或配對超時也不會釋放該名額。
  private unanswered(surveyId: string | SQLWrapper, userId: string | SQLWrapper) {
    return notExists(this.db.select({ id: surveyResponses.id }).from(surveyResponses)
      .where(and(eq(surveyResponses.surveyId, surveyId), eq(surveyResponses.respondentId, userId))));
  }

  async listAvailablePool(userId: string): Promise<MutualPoolItem[]> {
    return (await this.poolPage(userId)).items;
  }

  async poolPage(userId: string, cursor?: unknown) {
    let before;
    if (cursor !== undefined) {
      const parts = typeof cursor === 'string' && cursor.length < 90 ? cursor.split('|') : [];
      const [time, id] = parts;
      if (parts.length !== 2 || !UUID_RE.test(id) ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(time) ||
          !Number.isFinite(Date.parse(time)) || new Date(time).toISOString().slice(0, 23) !== time.slice(0, 23)) {
        throw new BadRequestException('分頁位置無效，請重新整理配對池。');
      }
      before = sql`(${mutualPairs.createdAt}, ${mutualPairs.id}) < (${time}::timestamptz, ${id}::uuid)`;
    }
    // 尚未發佈時可先瀏覽兩種問卷。有候選問卷時，先篩選再取最新 20 份。
    const modes = await this.db
      .selectDistinct({ needsProof })
      .from(mutualPairs)
      .innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId))
      .where(and(availablePair, eq(mutualPairs.aUserId, userId)));
    // 有站內問卷時，對方也必須至少還能填自己的一份站內問卷。
    const mine = alias(mutualPairs, 'my_waiting');
    const canFillMine = exists(this.db.select({ id: mine.id }).from(mine)
      .innerJoin(surveys, eq(surveys.id, mine.aSurveyId))
      .where(and(
        eq(mine.status, 'waiting'), eq(mine.aUserId, userId),
        openSurvey, eligibleOwner, eq(surveys.surveyorId, mine.aUserId), not(needsProof),
        this.unanswered(mine.aSurveyId, mutualPairs.aUserId),
      )));
    const rows = await this.db
      .select({
        id: mutualPairs.id,
        surveyId: mutualPairs.aSurveyId,
        surveyTitle: surveys.title,
        surveyDescription: surveys.description,
        category: surveys.category,
        external: needsProof,
        estimatedMinutes: surveys.estimatedMinutes,
        deadline: surveys.expiresAt,
        ownerUserId: mutualPairs.aUserId,
        ownerName: users.displayName,
        reputationScore: respondentProfiles.reputationScore,
        createdAt: mutualPairs.createdAt,
        // Preserve PostgreSQL microseconds across the JS Date boundary.
        stamp: sql<string>`to_char(${mutualPairs.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(mutualPairs)
      .innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId))
      .innerJoin(users, eq(users.id, mutualPairs.aUserId))
      .leftJoin(respondentProfiles, eq(respondentProfiles.userId, mutualPairs.aUserId))
      .where(
        and(
          availablePair, before,
          ne(mutualPairs.aUserId, userId),
          modes.length === 1 ? eq(needsProof, modes[0].needsProof) : undefined,
          or(needsProof, and(
            this.unanswered(mutualPairs.aSurveyId, userId),
            modes.length ? canFillMine : undefined,
          )),
        ),
      )
      .orderBy(desc(mutualPairs.createdAt), desc(mutualPairs.id))
      .limit(21);

    const items: MutualPoolItem[] = rows.slice(0, 20).map((row) => ({
      id: row.id,
      surveyId: row.surveyId,
      surveyTitle: row.surveyTitle,
      surveyDescription: row.surveyDescription,
      category: row.category,
      external: row.external,
      estimatedMinutes: row.estimatedMinutes,
      deadline: row.deadline,
      owner: {
        userId: memberMode()?'peer':row.ownerUserId,
        displayName: memberMode()?'互惠會員':row.ownerName ?? '對方',
        reputationScore: row.reputationScore ?? null,
      },
      createdAt: row.createdAt,
    }));
    return { items, nextCursor: rows.length > 20 ? rows[19].stamp + '|' + rows[19].id : null };
  }

  async matchByCode(userId: string, code: string): Promise<{ pairId: string }> {
    const normalized = code.trim();
    if (!normalized) throw new BadRequestException('請輸入互惠問卷編號');
    if (!UUID_RE.test(normalized)) throw new BadRequestException('互惠問卷編號格式不正確');

    const targetRows = await this.db
      .select()
      .from(mutualPairs)
      .innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId))
      .where(
        and(
          availablePair,
          or(eq(mutualPairs.id, normalized), eq(mutualPairs.aSurveyId, normalized)),
        ),
      )
      .limit(1);
    const target = targetRows[0]?.mutual_pairs;
    if (!target) throw new NotFoundException('找不到可配對的互惠問卷編號');
    if (target.aUserId === userId) throw new BadRequestException('不能配對自己的互惠問卷');

    const targetExternal = !!targetRows[0].surveys.externalUrl;
    const myWaitingRows = await this.db
      .select()
      .from(mutualPairs)
      .innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId))
      .where(
        and(
          availablePair,
          eq(mutualPairs.aUserId, userId),
          eq(needsProof, targetExternal),
          targetExternal ? undefined : this.unanswered(target.aSurveyId, userId),
          targetExternal ? undefined : this.unanswered(mutualPairs.aSurveyId, target.aUserId),
        ),
      )
      .orderBy(mutualPairs.createdAt, mutualPairs.id)
      .limit(1);
    const mine = myWaitingRows[0]?.mutual_pairs;
    if (!mine) {
      const mode = targetExternal ? '外部連結' : '站內填答';
      throw new BadRequestException(`找不到可配對的「${mode}」問卷，請確認已有同類型問卷在等待，且雙方都還能填答`);
    }
    if (mine.id === target.id) throw new BadRequestException('不能配對同一份互惠問卷');

    await this.matchTwoWaitingPairs(mine, target);
    return { pairId: mine.id };
  }

  // ─── 列出當前 user 的所有 mutual pairs ───────────────────────────────────────

  async listMyPairs(userId: string): Promise<MutualPairView[]> {
    // 先撈出所有 user 是 A 或 B 的 pair
    const rows = await this.db
      .select()
      .from(mutualPairs)
      .where(or(eq(mutualPairs.aUserId, userId), eq(mutualPairs.bUserId, userId)))
      .orderBy(desc(mutualPairs.createdAt));

    if (rows.length === 0) return [];

    // 把所有相關的 userId / surveyId 抓出來補資料
    const userIds = new Set<string>();
    const surveyIds = new Set<string>();
    for (const r of rows) {
      userIds.add(r.aUserId);
      surveyIds.add(r.aSurveyId);
      if (r.bUserId) userIds.add(r.bUserId);
      if (r.bSurveyId) surveyIds.add(r.bSurveyId);
    }

    const userRows = userIds.size
      ? await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(or(...[...userIds].map((id) => eq(users.id, id))))
      : [];
    const surveyRows = surveyIds.size
      ? await this.db.select({ id: surveys.id, title: surveys.title }).from(surveys).where(or(...[...surveyIds].map((id) => eq(surveys.id, id))))
      : [];
    const repRows = userIds.size
      ? await this.db
          .select({ userId: respondentProfiles.userId, reputationScore: respondentProfiles.reputationScore })
          .from(respondentProfiles)
          .where(or(...[...userIds].map((id) => eq(respondentProfiles.userId, id))))
      : [];

    const nameOf = new Map(userRows.map((u) => [u.id, u.displayName]));
    const titleOf = new Map(surveyRows.map((s) => [s.id, s.title]));
    const repOf = new Map(repRows.map((r) => [r.userId, r.reputationScore]));

    return rows.map((r) => this.buildView(r, userId, nameOf, titleOf, repOf));
  }

  private buildView(
    r: typeof mutualPairs.$inferSelect,
    me: string,
    nameOf: Map<string, string>,
    titleOf: Map<string, string>,
    repOf: Map<string, number>,
  ): MutualPairView {
    const iAm: 'a' | 'b' = r.aUserId === me ? 'a' : 'b';

    const selfSide: MutualSide =
      iAm === 'a'
        ? {
            userId: r.aUserId,
            displayName: nameOf.get(r.aUserId) ?? '(unknown)',
            reputationScore: repOf.get(r.aUserId) ?? null,
            surveyId: r.aSurveyId,
            surveyTitle: titleOf.get(r.aSurveyId) ?? '(unknown)',
            filledAt: r.bFilledAt, // 對方對我這份 survey 的填答時間
            responseId: r.bResponseId,
          }
        : {
            userId: r.bUserId!,
            displayName: nameOf.get(r.bUserId!) ?? '(unknown)',
            reputationScore: repOf.get(r.bUserId!) ?? null,
            surveyId: r.bSurveyId!,
            surveyTitle: titleOf.get(r.bSurveyId!) ?? '(unknown)',
            filledAt: r.aFilledAt,
            responseId: r.aResponseId,
          };

    const otherSide: MutualSide | null =
      iAm === 'a' && r.bUserId && r.bSurveyId
        ? {
            userId: r.bUserId,
            displayName: nameOf.get(r.bUserId) ?? '(unknown)',
            reputationScore: repOf.get(r.bUserId) ?? null,
            surveyId: r.bSurveyId,
            surveyTitle: titleOf.get(r.bSurveyId) ?? '(unknown)',
            filledAt: r.aFilledAt, // 我有沒有填對方
            responseId: r.aResponseId,
          }
        : iAm === 'b'
          ? {
              userId: r.aUserId,
              displayName: nameOf.get(r.aUserId) ?? '(unknown)',
              reputationScore: repOf.get(r.aUserId) ?? null,
              surveyId: r.aSurveyId,
              surveyTitle: titleOf.get(r.aSurveyId) ?? '(unknown)',
              filledAt: r.bFilledAt,
              responseId: r.bResponseId,
            }
          : null;

    let nextAction: MutualPairView['nextAction'] = 'wait_match';
    if (r.status === 'waiting') nextAction = 'wait_match';
    else if (r.status === 'both_done') nextAction = 'unlocked';
    else if (r.status === 'expired' || r.status === 'cancelled') nextAction = 'expired_or_dead';
    else {
      // matched / a_done / b_done
      const myFilledForOther = iAm === 'a' ? r.aFilledAt : r.bFilledAt;
      if (myFilledForOther) nextAction = 'wait_other_fill';
      else if (iAm === 'a' ? r.aResponseId : r.bResponseId) nextAction = 'review_pending';
      else nextAction = 'fill_other';
    }

    return {
      id: r.id,
      status: r.status,
      matchedAt: r.matchedAt,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
      iAm,
      self: r.status === 'both_done' ? selfSide : { ...selfSide, responseId: null },
      other: memberMode()&&otherSide?{...otherSide,userId:'peer',displayName:'互惠會員'}:otherSide,
      nextAction,
    };
  }

  // ─── 取得某個 pair + 該填的問卷詳情 ──────────────────────────────────────────

  async getPairWithSurvey(pairId: string, userId: string) {
    const rows = await this.db.select().from(mutualPairs).where(eq(mutualPairs.id, pairId)).limit(1);
    const pair = rows[0];
    if (!pair) throw new NotFoundException('配對不存在');

    const isA = pair.aUserId === userId;
    const isB = pair.bUserId === userId;
    if (!isA && !isB) throw new ForbiddenException('無權存取此配對');

    // 我要填的是「對方那份 survey」
    const targetSurveyId = isA ? pair.bSurveyId : pair.aSurveyId;
    const survey = targetSurveyId
      ? await this.loadSurveyWithQuestions(targetSurveyId, true)
      : null;

    // 解鎖後可以看「對方在我這份 survey 的填答」
    // A 看 B 的填答 = bResponseId on A's survey
    // B 看 A 的填答 = aResponseId on B's survey
    let unlocked: {
      mySurveyTitle: string;
      otherDisplayName: string;
      questions: Array<{
        id: string;
        title: string;
        type: string;
        sortOrder: number;
        config: Record<string, unknown> | null;
        options: Array<{ id: string; label: string; sortOrder: number }>;
        answer: {
          textAnswer: string | null;
          selectedOptionIds: string[] | null;
          ratingValue: number | null;
        } | null;
      }>;
    } | null = null;

    if (pair.status === 'both_done') {
      const mySurveyId = isA ? pair.aSurveyId : pair.bSurveyId!;
      const otherResponseId = isA ? pair.bResponseId : pair.aResponseId;
      const otherUserId = isA ? pair.bUserId! : pair.aUserId;

      const mySurvey = await this.loadSurveyWithQuestions(mySurveyId);
      const otherUserRow = await this.db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, otherUserId))
        .limit(1);

      let answerRows: Array<{
        questionId: string;
        textAnswer: string | null;
        selectedOptionIds: unknown;
        ratingValue: number | null;
      }> = [];
      if (otherResponseId) {
        answerRows = await this.db
          .select({
            questionId: responseAnswers.questionId,
            textAnswer: responseAnswers.textAnswer,
            selectedOptionIds: responseAnswers.selectedOptionIds,
            ratingValue: responseAnswers.ratingValue,
          })
          .from(responseAnswers)
          .innerJoin(surveyResponses, eq(surveyResponses.id, responseAnswers.responseId))
          .where(and(
            eq(responseAnswers.responseId, otherResponseId),
            eq(responseAnswers.surveyId, mySurveyId),
            eq(surveyResponses.surveyId, mySurveyId),
            eq(surveyResponses.respondentId, otherUserId),
            inArray(surveyResponses.status, ['submitted', 'rewarded']),
          ));
      }
      if (mySurvey) {
        const answerByQ = new Map(answerRows.map(a => [a.questionId, a]));
        // 解鎖後仍沿用問卷匯出的遮蔽規則，包含「其他」選項的補充文字。
        const unlockedAnswer = (q: (typeof mySurvey.questions)[number]) => {
          const answer = answerByQ.get(q.id);
          if (!answer || isBlankTextAnswer(q, answer)) return null;
          if ((q.config as { encrypted?: boolean })?.encrypted) {
            return { textAnswer: ENCRYPTED_ANSWER_PLACEHOLDER, selectedOptionIds: null, ratingValue: null };
          }
          return {
            textAnswer: redactExportAnswer(answer.textAnswer, q) || null,
            selectedOptionIds: Array.isArray(answer.selectedOptionIds) ? answer.selectedOptionIds as string[] : null,
            ratingValue: answer.ratingValue,
          };
        };
        unlocked = {
          mySurveyTitle: mySurvey.title,
          otherDisplayName: memberMode()?'互惠會員':otherUserRow[0]?.displayName ?? '對方',
          questions: mySurvey.questions.map((q) => ({
            id: q.id,
            title: q.title,
            type: q.type,
            sortOrder: q.sortOrder,
            config: (q.config as Record<string, unknown> | null) ?? null,
            options: q.options.map((o) => ({ id: o.id, label: o.label, sortOrder: o.sortOrder })),
            answer: unlockedAnswer(q),
          })),
        };
      }
    }

    // 配對尚未解鎖時，對方只能看到進度。評分也要等雙方互評後才公開。
    const done = pair.status === 'both_done';
    const rated = pair.aRating != null && pair.bRating != null;
    const visiblePair = {
      ...pair,
      ...(memberMode()?{
        aUserId:isA?userId:'peer',
        bUserId:isB?userId:pair.bUserId?'peer':null,
      }:{}),
      aResponseId: isA || done ? pair.aResponseId : null,
      bResponseId: isB || done ? pair.bResponseId : null,
      aProofUrl: isA || done ? pair.aProofUrl : null,
      bProofUrl: isB || done ? pair.bProofUrl : null,
      aRating: isA || rated ? pair.aRating : null,
      bRating: isB || rated ? pair.bRating : null,
    };
    return { pair: visiblePair, survey, unlocked };
  }

  private async loadSurveyWithQuestions(surveyId: string, forRespondent = false) {
    const surveyRows = await this.db
      .select()
      .from(surveys)
      .where(eq(surveys.id, surveyId))
      .limit(1);
    const survey = surveyRows[0];
    if (!survey) return null;

    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const options = qIds.length
      ? await this.db
          .select()
          .from(questionOptions)
          .where(or(...qIds.map((id) => eq(questionOptions.questionId, id))))
          .orderBy(questionOptions.sortOrder)
      : [];

    const logicRules = forRespondent ? await this.db.select().from(surveyLogicRules)
      .where(eq(surveyLogicRules.surveyId, surveyId)).orderBy(surveyLogicRules.sortOrder) : [];
    return {
      logicRules: respondentRules(logicRules),
      id: survey.id, title: survey.title, description: survey.description, externalUrl: survey.externalUrl,
      questions: questions.map((q) => ({
        ...q,
        config: forRespondent ? respondentConfig(q.config) : q.config,
        options: options.filter((o) => o.questionId === q.id),
      })),
    };
  }

  // ─── 停權檢查（共享 standard 的邏輯）──────────────────────────────────────

  private async assertNotSuspended(db: DbExecutor, userId: string): Promise<void> {
    const [account] = await db.select({ status: users.status }).from(users).where(eq(users.id, userId));
    if (account?.status !== 'active') throw new ForbiddenException('帳號暫停互惠');
    const rows = await db
      .select({
        suspendedUntil: respondentProfiles.suspendedUntil,
        suspendedReason: respondentProfiles.suspendedReason,
      })
      .from(respondentProfiles)
      .where(eq(respondentProfiles.userId, userId))
      .limit(1);

    const profile = rows[0];
    if (!profile?.suspendedUntil) return;

    const now = new Date();
    if (profile.suspendedUntil > now) {
      const days = Math.ceil(
        (profile.suspendedUntil.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
      );
      throw new ForbiddenException(
        `${profile.suspendedReason ?? '帳號暫停接案'}（剩 ${days} 天）`,
      );
    }
  }

  // ─── 把現有 mutual 問卷重新放回 waiting 池 ────────────────────────────────

  private async activePairForSurvey(db: DbExecutor, surveyId: string) {
    const [pair] = await db.select({ id: mutualPairs.id }).from(mutualPairs)
      .where(and(
        or(eq(mutualPairs.aSurveyId, surveyId), eq(mutualPairs.bSurveyId, surveyId)),
        inArray(mutualPairs.status, ['waiting', 'matched', 'a_done', 'b_done']),
      )).limit(1);
    return pair;
  }

  private async enqueueIfAvailable(userId: string, surveyId: string) {
    // 手動和退件後自動進池共用問卷鎖。配對後 B 方的等待列會被刪除，僅靠 A 方唯一索引不足。
    return this.db.transaction(async tx => {
      const [survey] = await tx
        .select({ surveyorId: surveys.surveyorId, type: surveys.type, status: surveys.status, expiresAt: surveys.expiresAt })
        .from(surveys)
        .where(eq(surveys.id, surveyId))
        .for('update');
      if (!survey) throw new NotFoundException('問卷不存在');
      if (survey.surveyorId !== userId) throw new ForbiddenException('無權操作此問卷');
      if (survey.type !== 'mutual') throw new BadRequestException('僅互惠問卷可進配對池');
      if (survey.status !== 'published') throw new BadRequestException('問卷需上架後才能進配對池');
      if (survey.expiresAt && survey.expiresAt <= new Date()) throw new BadRequestException('問卷已到期');
      await this.assertNotSuspended(tx, userId);
      if (await this.activePairForSurvey(tx, surveyId)) return false;

      const [inserted] = await tx.insert(mutualPairs)
        .values({ aUserId: userId, aSurveyId: surveyId, status: 'waiting' })
        .onConflictDoNothing()
        .returning({ id: mutualPairs.id });
      return !!inserted;
    });
  }

  async reEnqueueSurvey(userId: string, surveyId: string): Promise<{ pairId: string }> {
    if (!await this.enqueueIfAvailable(userId, surveyId)) {
      throw new BadRequestException('此問卷已在配對池中或正在配對');
    }

    await this.tryOnDemandMatch();
    // 即時配對可能合併到對方的等待列，回傳目前可開啟的配對編號。
    const pair = await this.activePairForSurvey(this.db, surveyId);
    if (!pair) throw new BadRequestException('配對狀態已變更，請重新整理互惠列表');
    return { pairId: pair.id };
  }

  // 兩種提交都依對方問卷判定填答方式，避免站內答案和外部截圖混用。
  private async submissionTarget(
    db: DbExecutor,
    pair: typeof mutualPairs.$inferSelect | undefined,
    userId: string,
    mode: 'answers' | 'proof',
  ) {
    if (!pair) throw new NotFoundException('配對不存在');

    const isA = pair.aUserId === userId;
    const isB = pair.bUserId === userId;
    if (!isA && !isB) throw new ForbiddenException('無權更新此配對');
    if (pair.status === 'expired' || pair.status === 'cancelled' || pair.status === 'both_done' ||
        (pair.expiresAt && pair.expiresAt.getTime() <= Date.now())) {
      throw new BadRequestException('此配對已結束');
    }
    if (pair.status === 'waiting' || !pair.bUserId) {
      throw new BadRequestException('尚未配對到對手');
    }

    await this.assertNotSuspended(db, userId);

    // 我要填的是「對方那份 survey」
    const targetSurveyId = isA ? pair.bSurveyId : pair.aSurveyId;
    if (!targetSurveyId) throw new BadRequestException('配對缺少目標問卷');

    // 我先前是否已提交過？
    const myFilledBefore = isA ? pair.aFilledAt : pair.bFilledAt;
    if (myFilledBefore || (isA ? pair.aResponseId : pair.bResponseId)) {
      throw new BadRequestException('你已提交過此配對的填答');
    }

    const [target] = await db.select({ needsProof }).from(surveys).where(and(
      eq(surveys.id, targetSurveyId), openSurvey, eligibleOwner,
      eq(surveys.surveyorId, isA ? pair.bUserId : pair.aUserId),
    )).limit(1);
    if (!target) throw new BadRequestException('對方問卷目前未開放填答');
    if (target.needsProof && mode !== 'proof') throw new BadRequestException('外部問卷請上傳完成截圖');
    if (!target.needsProof && mode !== 'answers') throw new BadRequestException('站內問卷請提交填答內容');
    return { pair, isA, targetSurveyId };
  }

  // ─── 提交對方問卷的填答（mutual 專用、minimal path）─────────────────────────

  async submitMutualResponse(
    pairId: string,
    userId: string,
    answers: Array<{ questionId: string; textAnswer?: string; selectedOptionIds?: string[]; ratingValue?: number }>,
  ) {
    const rows = await this.db.select().from(mutualPairs).where(eq(mutualPairs.id, pairId)).limit(1);
    const { targetSurveyId } = await this.submissionTarget(this.db, rows[0], userId, 'answers');

    const fields = await this.db.select().from(surveyQuestions).where(eq(surveyQuestions.surveyId, targetSurveyId));
    const { visibleAnswers } = await validateSubmission(this.db, fields, answers);
    const rules = await this.db.select().from(surveyLogicRules).where(eq(surveyLogicRules.surveyId, targetSurveyId));
    answers = await visibleAnswers(rules);
    const encryptedIds = new Set(fields.filter(q => (q.config as { encrypted?: boolean })?.encrypted || (q.config as {variant?:string})?.variant==='attachment').map(q => q.id));
    if (encryptedIds.size && !this.crypto) throw new BadRequestException('個資加密服務未就緒');

    const now = new Date();
    // 同一人同時送出時只接受一份，作答與答案一併寫入。
    const responseId = await this.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(surveyResponses)
        .values({
          surveyId: targetSurveyId,
          respondentId: userId,
          status: 'in_progress',
        })
        .onConflictDoNothing({ target: [surveyResponses.surveyId, surveyResponses.respondentId] })
        .returning({ id: surveyResponses.id });
      if (!inserted) throw new BadRequestException('你已提交過此配對的填答');

      if (answers.length > 0) {
        await tx.insert(responseAnswers).values(
          answers.map((a) => ({
            responseId: inserted.id,
            surveyId: targetSurveyId, // 反正規化（§3-B1）
            questionId: a.questionId,
            textAnswer: a.textAnswer && encryptedIds.has(a.questionId) ? this.crypto!.encrypt(a.textAnswer) : a.textAnswer ?? null,
            selectedOptionIds: a.selectedOptionIds ?? null,
            ratingValue: a.ratingValue ?? null,
          })),
        );
      }
      return inserted.id;
    });

    // 審核在交易外執行，失敗時只撤回本次尚未完成的暫存。
    let pair: typeof mutualPairs.$inferSelect;
    let breakdown: QualityBreakdown;
    try {
      breakdown = await this.qualityAudit.audit(responseId, { fillDurationSeconds: null });
      if (!breakdown || (breakdown.llmUnavailable && breakdown.status === 'suspicious')) {
        throw new ServiceUnavailableException();
      }
      pair = await this.finalizeSubmission(pairId, userId, responseId, breakdown, now);
    } catch (err) {
      await this.db.delete(surveyResponses).where(and(
        eq(surveyResponses.id, responseId),
        eq(surveyResponses.status, 'in_progress'),
      ));
      if (err instanceof BadRequestException || err instanceof ForbiddenException || err instanceof NotFoundException) throw err;
      this.logger.error(`Mutual submission could not be finalized for response ${responseId}`);
      throw new ServiceUnavailableException('填答暫時無法完成，請保留此頁並稍後重試。');
    }

    if (breakdown.status === 'rejected') {
      // 扣分失敗不阻擋對方重新進池。扣分與可返還的實扣數須同時成功。
      await this.db.transaction(tx => this.recordMutualDebit(tx, responseId, userId, false))
        .catch(() => this.logger.error(`Mutual reputation debit failed for pair ${pair.id}`));
      await this.handleRejection(pair, userId, breakdown.finalScore);
      throw new BadRequestException(
        `填答品質未達標（分數 ${breakdown.finalScore}），此配對已取消。請重新發佈互惠問卷。`,
      );
    }

    if (breakdown.status === 'suspicious') {
      await this.notifyAfterCommit({
        userId, title: '互惠填答待複核', body: '已保留你的填答，人工複核通過後會更新配對進度。', metadata: { pairId },
      });
      return { responseId, pairId };
    }

    if (breakdown.status === 'passed') {
      await this.reputation.adjust(userId, 1, '互惠填答通過 AI 品質審核')
        .catch(() => this.logger.error(`Mutual reputation credit failed for response ${responseId}`));
    }

    await this.onAccepted(pair, userId);
    return { responseId, pairId };
  }

  private async onAccepted(pair: typeof mutualPairs.$inferSelect, userId: string) {
    await this.notifyFilled(pair, userId);

    // 僅在通過審核後發放一次轉盤機會。
    if(!memberMode())this.spin
      ?.grantChance(userId, 1, '完成互惠填答')
      .catch((err: unknown) => this.logger.error(`轉盤次數發放失敗 user=${userId}`, err));
  }

  // 審核期間配對可能已結束。鎖定後重新檢查，讓作答結果與配對狀態一起寫入或回滾。
  private async finalizeSubmission(
    pairId: string,
    userId: string,
    responseId: string,
    breakdown: QualityBreakdown,
    submittedAt: Date,
  ) {
    return this.db.transaction(async tx => {
      const [current] = await tx.select().from(mutualPairs).where(eq(mutualPairs.id, pairId)).for('update');
      const { pair, isA, targetSurveyId } = await this.submissionTarget(tx, current, userId, 'answers');
      const rejected = breakdown.status === 'rejected';
      const [recorded] = await tx.update(surveyResponses).set({
        qualityScore: breakdown.finalScore,
        qualityBreakdown: breakdown,
        status: rejected ? 'rejected' : breakdown.status === 'suspicious' ? 'pending_review' : 'submitted',
        submittedAt,
      }).where(and(
        eq(surveyResponses.id, responseId), eq(surveyResponses.status, 'in_progress'),
        eq(surveyResponses.surveyId, targetSurveyId), eq(surveyResponses.respondentId, userId),
      )).returning({ id: surveyResponses.id });
      if (!recorded) throw new BadRequestException('作答狀態已變更，請重新整理後確認');

      const now = new Date();
      const otherFilled = isA ? pair.bFilledAt : pair.aFilledAt;
      const [updated] = await tx.update(mutualPairs).set(rejected ? {
        status: 'cancelled', updatedAt: now,
      } : breakdown.status === 'suspicious' ? {
        ...(isA ? { aResponseId: responseId } : { bResponseId: responseId }),
        updatedAt: now,
      } : {
        ...(isA ? { aResponseId: responseId, aFilledAt: now } : { bResponseId: responseId, bFilledAt: now }),
        status: otherFilled ? 'both_done' : (isA ? 'a_done' : 'b_done'),
        updatedAt: now,
      }).where(eq(mutualPairs.id, pairId)).returning();
      return updated;
    });
  }

  // 一般問卷仍由原本的預算、計數和發獎流程處理。互惠複核只改動原配對。
  async reviewIfMutual(responseId: string, approve: boolean, reason?: string) {
    const [response] = await this.db.select({
      user: surveyResponses.respondentId, survey: surveyResponses.surveyId, score: surveyResponses.qualityScore,
    }).from(surveyResponses).innerJoin(surveys, eq(surveys.id, surveyResponses.surveyId))
      .where(and(eq(surveyResponses.id, responseId), eq(surveys.type, 'mutual'))).limit(1);
    if (!response) return undefined;

    const userId = response.user;
    const updated = await this.db.transaction(async tx => {
      const [pair] = await tx.select().from(mutualPairs).where(or(
        eq(mutualPairs.aResponseId, responseId), eq(mutualPairs.bResponseId, responseId),
      )).for('update');
      if (!pair) throw new ConflictException('此互惠填答無需複核');
      const isA = pair.aResponseId === responseId;
      if ((isA ? pair.aUserId : pair.bUserId) !== userId || (isA ? pair.bSurveyId : pair.aSurveyId) !== response.survey) {
        throw new ConflictException('互惠配對資料不符');
      }
      const note = !approve && reason?.trim() ? '人工複核：' + maskIdentifiers(reason.trim()) : null;
      const [saved] = await tx.update(surveyResponses).set({
        status: approve ? 'submitted' : 'rejected',
        qualityBreakdown: sql`coalesce(${surveyResponses.qualityBreakdown}, '{}'::jsonb) ||
          ${JSON.stringify({ manuallyApproved: approve, status: approve ? 'passed' : 'rejected' })}::jsonb`,
        suspiciousFlags: note ? sql`coalesce(${surveyResponses.suspiciousFlags}, '[]'::jsonb) || ${JSON.stringify([note])}::jsonb` : undefined,
      }).where(and(eq(surveyResponses.id, responseId), eq(surveyResponses.status, 'pending_review')))
        .returning({ id: surveyResponses.id });
      if (!saved) throw new ConflictException('此填答已複核');

      const now = new Date();
      if (!['matched', 'a_done', 'b_done'].includes(pair.status) || (pair.expiresAt && pair.expiresAt <= now)) return null;
      const otherFilled = isA ? pair.bFilledAt : pair.aFilledAt;
      const [next] = await tx.update(mutualPairs).set(approve ? {
        ...(isA ? { aFilledAt: now } : { bFilledAt: now }),
        status: otherFilled ? 'both_done' : isA ? 'a_done' : 'b_done', updatedAt: now,
      } : { status: 'cancelled', updatedAt: now }).where(eq(mutualPairs.id, pair.id)).returning();
      if (approve) await this.reputation.adjust(userId, 1, '互惠填答通過人工複核', tx);
      else await this.recordMutualDebit(tx, responseId, userId, true);
      return next;
    });

    if (!updated) return { message: '複核已記錄，配對已結束', responseId };
    if (approve) await this.onAccepted(updated, userId);
    else await this.handleRejection(updated, userId, response.score ?? 0, true);
    return { message: approve ? '互惠填答已核准' : '互惠填答已退件', responseId };
  }

  private async recordMutualDebit(tx: DbExecutor, responseId: string, userId: string, manual: boolean) {
    const [rejected] = await tx.select({ id: surveyResponses.id }).from(surveyResponses)
      .where(and(eq(surveyResponses.id, responseId), eq(surveyResponses.status, 'rejected'))).for('update');
    if (!rejected) return;
    const [profile] = await tx.select({ score: respondentProfiles.reputationScore }).from(respondentProfiles)
      .where(eq(respondentProfiles.userId, userId)).for('update');
    const after = await this.reputation.adjust(userId, -3, manual ? '互惠填答未通過人工複核' : '互惠填答未通過 AI 品質審核', tx);
    const debit = profile && after != null ? Math.max(0, Math.min(3, profile.score - after)) : 0;
    await tx.update(surveyResponses).set({
      qualityBreakdown: sql`coalesce(${surveyResponses.qualityBreakdown}, '{}'::jsonb)
        || jsonb_build_object('reputationDebit', ${debit}::int)`,
    }).where(eq(surveyResponses.id, responseId));
  }

  private async handleRejection(
    pair: typeof mutualPairs.$inferSelect,
    cheaterId: string,
    score: number,
    manual = false,
  ) {
    this.logger.warn(`Mutual pair cancelled by quality review: pair=${pair.id} cheater=${cheaterId.slice(0, 8)} score=${score}`);

    await this.notifications.create({
      userId: cheaterId,
      type: 'system',
      title: manual ? '互惠配對已取消（人工複核）' : '互惠配對已取消（AI 退件）',
      body: `你的填答未通過品質審核（分數 ${score}），此配對已取消。請重新發佈互惠問卷。`,
      metadata: { pairId: pair.id, score },
    }).catch(() => this.logger.error(`Mutual rejection notification failed for pair ${pair.id}`));

    const otherId = pair.aUserId === cheaterId ? pair.bUserId : pair.aUserId;
    if (otherId) {
      await this.notifications.create({
        userId: otherId,
        type: 'system',
        title: '互惠配對已取消',
        body: '對方填答未通過品質審核，此配對已取消。系統會幫你自動重新進入配對池。',
        metadata: { pairId: pair.id },
      }).catch(() => this.logger.error(`Mutual cancellation notification failed for pair ${pair.id}`));

      // 自動把對方那份問卷重新放回池子等下一輪配對
      const otherSurveyId = pair.aUserId === cheaterId ? pair.bSurveyId : pair.aSurveyId;
      if (otherSurveyId) {
        try {
          await this.enqueueIfAvailable(otherId, otherSurveyId);
        } catch (err) {
          this.logger.warn(`Re-enqueue mutual survey ${otherSurveyId} failed`, err);
        }
      }
    }
  }

  // ─── Phase C-3: 外部連結互惠 — 上傳截圖證明 ─────────────────────────────────

  async submitProof(pairId: string, userId: string, proofUrl: string) {
    const url = URL.canParse(proofUrl) ? new URL(proofUrl) : null;
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw new BadRequestException('請提供不含帳密的 http 或 https 截圖連結');
    }
    return this.saveProof(pairId,userId,proofUrl);
  }

  async submitImage(pairId:string,userId:string, input?:Buffer) {
    if (!input?.length) throw new BadRequestException('請選取圖片');
    if (!this.crypto) throw new ServiceUnavailableException('圖片保護服務未就緒');
    const [pair] = await this.db.select().from(mutualPairs).where(eq(mutualPairs.id,pairId));
    // Reject unrelated and repeated uploads before decoding. Recheck under the row lock below.
    await this.submissionTarget(this.db,pair,userId,'proof');
    const image=await sanitizeProof(input);
    return this.saveProof(pairId,userId,null,this.crypto.encrypt(image.toString('base64')));
  }

  async readImage(pairId:string,userId:string,side:string) {
    const missing=()=>new NotFoundException('圖片已到期或無法查看');
    if (!['a','b'].includes(side) || !this.crypto) throw missing();
    const {rows} = await this.db.execute<{ciphertext:string}>(sql`
      SELECT i.ciphertext FROM mutual_private_images i JOIN mutual_pairs p ON p.id=i.pair_id
      WHERE i.pair_id=${pairId} AND i.side=${side} AND i.expires_at>now()
        AND i.owner_id=CASE i.side WHEN 'a' THEN p.a_user_id ELSE p.b_user_id END
        AND ${userId}::uuid IN (p.a_user_id,p.b_user_id)
        AND p.status NOT IN ('cancelled','expired')
        AND (p.status='both_done' OR (i.owner_id=${userId} AND p.expires_at>now()))`);
    if (!rows[0]) throw missing();
    return Buffer.from(this.crypto.decrypt(rows[0].ciphertext),'base64');
  }

  @Cron(CronExpression.EVERY_HOUR)
  async purgeProofImages() {
    if (process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true') {
      await this.db.execute(sql`DELETE FROM mutual_private_images i WHERE expires_at<=now()
        OR EXISTS (SELECT 1 FROM mutual_pairs p WHERE p.id=i.pair_id AND p.status IN ('cancelled','expired'))`);
    }
  }

  private async saveProof(pairId:string,userId:string,link:string|null,ciphertext?:string) {
    // 鎖定配對後再判定雙方完成狀態，避免同時提交覆寫彼此的進度。
    const { pair, isA, status } = await this.db.transaction(async tx => {
      const [row] = await tx.select().from(mutualPairs).where(eq(mutualPairs.id, pairId)).for('update');
      const { pair, isA } = await this.submissionTarget(tx, row, userId, 'proof');
      const now = new Date();
      const side = isA ? 'a' : 'b';
      const proofUrl = link ?? 'private:'+side;
      if (ciphertext) {
        await tx.execute(sql`INSERT INTO mutual_private_images(pair_id,side,owner_id,ciphertext)
          VALUES (${pairId},${side},${userId},${ciphertext})`);
      }
      const otherProof = isA ? pair.bProofUrl : pair.aProofUrl;
      const [updated] = await tx.update(mutualPairs).set({
        ...(isA ? { aProofUrl: proofUrl, aFilledAt: now } : { bProofUrl: proofUrl, bFilledAt: now }),
        status: otherProof ? 'both_done' : (isA ? 'a_done' : 'b_done'),
        updatedAt: now,
      }).where(eq(mutualPairs.id, pairId)).returning({ status: mutualPairs.status });
      return { pair, isA, status: updated.status };
    });

    // 通知
    const otherId = isA ? pair.bUserId : pair.aUserId;
    if (status === 'both_done') {
      for (const uid of [pair.aUserId, pair.bUserId].filter(Boolean) as string[]) {
        await this.notifyAfterCommit({
          userId: uid,
          title: '互惠雙方都已上傳截圖',
          body: '雙方都完成外部問卷並上傳截圖，現在可以互相評分了。',
          metadata: { pairId },
        });
      }
    } else if (otherId) {
      await this.notifyAfterCommit({
        userId: otherId,
        title: '對方已上傳完成截圖',
        body: '輪到你完成外部問卷並上傳截圖，雙方完成後即可互評。',
        metadata: { pairId },
      });
    }

    return { pairId, status };
  }

  // ─── Phase C-3: 互評信譽 ────────────────────────────────────────────────────

  async rateOther(pairId: string, userId: string, rating: number) {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new BadRequestException('評分需在 1-5 之間');

    const delta = rating >= 4 ? 2 : rating <= 2 ? -3 : 0;
    // 鎖定後才檢查是否已評分，並讓評分、信譽分和歷史紀錄一起成功或回滾。
    const { otherId, applied } = await this.db.transaction(async tx => {
      const [pair] = await tx.select().from(mutualPairs).where(eq(mutualPairs.id, pairId)).for('update');
      if (!pair) throw new NotFoundException('配對不存在');
      const isA = pair.aUserId === userId;
      if (!isA && pair.bUserId !== userId) throw new ForbiddenException('無權評分此配對');
      if (pair.status !== 'both_done' || !pair.bUserId || !pair.aProofUrl || !pair.bProofUrl) {
        throw new BadRequestException('雙方都完成並上傳截圖後才能互評');
      }
      if ((isA ? pair.aRating : pair.bRating) != null) {
        throw new BadRequestException('你已經評過分了');
      }

      const recipient = isA ? pair.bUserId : pair.aUserId;
      // Serialize this rater across different pairs, including when the A/B roles change.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      await this.assertNotSuspended(tx, userId);
      const now = new Date();
      const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const [recent] = await tx.select({id: mutualPairs.id}).from(mutualPairs).where(or(
        and(eq(mutualPairs.aUserId, userId), eq(mutualPairs.bUserId, recipient), gt(mutualPairs.aRatedAt, cutoff)),
        and(eq(mutualPairs.bUserId, userId), eq(mutualPairs.aUserId, recipient), gt(mutualPairs.bRatedAt, cutoff)),
      )).limit(1);
      const applied = recent ? 0 : delta;
      await tx.update(mutualPairs)
        .set(isA ? { aRating: rating, aRatedAt: now, updatedAt: now } : { bRating: rating, bRatedAt: now, updatedAt: now })
        .where(eq(mutualPairs.id, pairId));
      if (applied !== 0) {
        await this.reputation.adjust(recipient, applied, `互惠互評 ${rating} 星`, tx);
      }
      return { otherId: recipient, applied };
    });

    await this.notifyAfterCommit({
      userId: otherId,
      title: '你收到一則互惠評分',
      body: '對方已完成評分。雙方都評分後，可在互惠紀錄中查看星等。',
      metadata: { pairId },
    });

    return { pairId, rating, otherReputationDelta: applied };
  }

  // 資料已寫入，單筆通知失敗不應讓提交回報失敗，也不能中斷後續通知或獎勵。
  private async notifyAfterCommit(dto: {
    userId: string;
    title: string;
    body: string;
    metadata: { pairId: string; rating?: number };
  }) {
    try {
      await this.notifications.create({ type: 'system', ...dto });
    } catch {
      this.logger.error(`Failed to create mutual notification for pair ${dto.metadata.pairId}`);
    }
  }

  private async notifyFilled(pair: typeof mutualPairs.$inferSelect, userId: string) {
    const pairId = pair.id;
    const isA = pair.aUserId === userId;
    if (pair.status === 'both_done') {
      // 雙方都過，兩邊都通知解鎖
      await this.notifyAfterCommit({
        userId: pair.aUserId,
        title: '互惠問卷已解鎖',
        body: '你和配對對手都已完成填答，可查看對方的填答結果。',
        metadata: { pairId },
      });
      if (pair.bUserId) {
        await this.notifyAfterCommit({
          userId: pair.bUserId,
          title: '互惠問卷已解鎖',
          body: '你和配對對手都已完成填答，可查看對方的填答結果。',
          metadata: { pairId },
        });
      }
    } else {
      const otherUserId = isA ? pair.bUserId : pair.aUserId;
      if (otherUserId && !(isA ? pair.bResponseId : pair.aResponseId)) {
        await this.notifyAfterCommit({
          userId: otherUserId,
          title: '對方已完成互惠填答',
          body: '輪到你填答對方的問卷了，72 小時內完成即可解鎖。',
          metadata: { pairId },
        });
      }
    }
  }

  // ─── 配對 cron：每 30 秒掃一次 waiting pool ────────────────────────────────
  // 只配對填答方式相同的不同使用者，同類別優先，再依等待順序配對。

  @Cron(CronExpression.EVERY_30_SECONDS)
  async matchWaitingPairs() {
    // P3: 多實例下只讓一台執行；無 lock（測試 / 單實例）→ 直接跑。
    if (this.lock) {
      await this.lock.withLock(MATCH_LOCK_KEY, MATCH_LOCK_TTL_MS, () => this.doMatchWaitingPairs());
    } else {
      await this.doMatchWaitingPairs();
    }
  }

  /** 實際配對邏輯（與原 matchWaitingPairs 內容相同；測試直呼上方 wrapper 時走這裡） */
  async doMatchWaitingPairs() {
    const waiting = await this.db
      .select({
        id: mutualPairs.id,
        aUserId: mutualPairs.aUserId,
        aSurveyId: mutualPairs.aSurveyId,
        createdAt: mutualPairs.createdAt,
        category: surveys.category,
        needsProof,
      })
      .from(mutualPairs)
      .innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId))
      .where(availablePair)
      .orderBy(mutualPairs.createdAt, mutualPairs.id);

    if (waiting.length < 2) return;

    // 一次查出等待者對池內問卷的既有作答，避免逐一查詢所有候選組合。
    const respondents = this.db.select({ id: mutualPairs.aUserId }).from(mutualPairs)
      .where(eq(mutualPairs.status, 'waiting'));
    const prior = await this.db.select({
      surveyId: surveyResponses.surveyId, userId: surveyResponses.respondentId,
    }).from(surveyResponses)
      .innerJoin(mutualPairs, eq(mutualPairs.aSurveyId, surveyResponses.surveyId))
      .where(and(eq(mutualPairs.status, 'waiting'), inArray(surveyResponses.respondentId, respondents)));
    const answered = new Set(prior.map(row => `${row.surveyId}:${row.userId}`));
    const used = new Set<string>();

    for (let i = 0; i < waiting.length; i++) {
      const a = waiting[i];
      if (used.has(a.id)) continue;

      const compatible = (x: typeof a) =>
        !used.has(x.id) && x.aUserId !== a.aUserId && x.needsProof === a.needsProof &&
        (a.needsProof || (!answered.has(`${a.aSurveyId}:${x.aUserId}`) && !answered.has(`${x.aSurveyId}:${a.aUserId}`)));
      const sameCategory = a.category && waiting.find(x => compatible(x) && x.category === a.category);
      const b = sameCategory || waiting.find(compatible);
      if (!b) continue;

      try {
        await this.matchTwoWaitingPairs(a, b);
        used.add(a.id);
        used.add(b.id);
      } catch (err) {
        this.logger.error(`配對失敗 pair=${a.id}/${b.id}`, err);
      }
    }
  }

  private async matchTwoWaitingPairs(
    a: Pick<typeof mutualPairs.$inferSelect, 'id' | 'aUserId' | 'aSurveyId'>,
    b: Pick<typeof mutualPairs.$inferSelect, 'id' | 'aUserId' | 'aSurveyId'>,
  ) {
    const now = new Date();
    if (a.aUserId === b.aUserId) throw new BadRequestException('不能與自己配對');

    await this.db.transaction(async (tx) => {
      // 兩人同時以對方編號配對時，一律按相同順序鎖定兩筆待配對紀錄。
      const candidates = await tx.select({ id: mutualPairs.id, external: needsProof, deadline: surveys.expiresAt,
        owner: mutualPairs.aUserId, survey: mutualPairs.aSurveyId })
        .from(mutualPairs).innerJoin(surveys, eq(surveys.id, mutualPairs.aSurveyId))
        .where(and(availablePair, inArray(mutualPairs.id, [a.id, b.id])))
        .orderBy(mutualPairs.id).for('update', { of: mutualPairs });
      if (candidates.length !== 2 || candidates[0].external !== candidates[1].external ||
          ![a,b].every(x => candidates.some(c => c.id === x.id && c.owner === x.aUserId && c.survey === x.aSurveyId))) {
        throw new BadRequestException('配對條件已變更，請重新選擇');
      }
      const expiresAt = new Date(Math.min(now.getTime() + MUTUAL_TTL_MS,
        ...candidates.map(c => c.deadline?.getTime() ?? Infinity)));
      if (expiresAt.getTime() <= Date.now()) throw new BadRequestException('問卷已到期');
      const updated = await tx
        .update(mutualPairs)
        .set({
          status: 'matched',
          bUserId: b.aUserId,
          bSurveyId: b.aSurveyId,
          matchedAt: now,
          expiresAt,
          updatedAt: now,
        })
        .where(and(eq(mutualPairs.id, a.id), eq(mutualPairs.status, 'waiting')))
        .returning({ id: mutualPairs.id });
      if (!updated[0]) throw new BadRequestException('你的互惠問卷已不在配對池中');

      const deleted = await tx
        .delete(mutualPairs)
        .where(and(eq(mutualPairs.id, b.id), eq(mutualPairs.status, 'waiting')))
        .returning({ id: mutualPairs.id });
      if (!deleted[0]) throw new BadRequestException('對方互惠問卷已被配對，請重新選擇');
    });

    this.logger.log(`Matched mutual pair: A=${a.aUserId.slice(0, 8)} B=${b.aUserId.slice(0, 8)}`);

    try {
      await this.notifications.create({
        userId: a.aUserId,
        type: 'system',
        title: '互惠配對成功',
        body: '你的互惠問卷已配對到對手，請去填寫對方的問卷。',
        metadata: { pairId: a.id },
      });
    } catch (err) {
      this.logger.error(`Failed to notify A (userId=${a.aUserId}) on match`, err);
    }
    try {
      await this.notifications.create({
        userId: b.aUserId,
        type: 'system',
        title: '互惠配對成功',
        body: '你的互惠問卷已配對到對手，請去填寫對方的問卷。',
        metadata: { pairId: a.id },
      });
    } catch (err) {
      this.logger.error(`Failed to notify B (userId=${b.aUserId}) on match`, err);
    }
  }

  /** 進池時立即嘗試一次配對（on-demand）；錯誤只 log，不拋出。 */
  async tryOnDemandMatch(): Promise<void> {
    try {
      await this.doMatchWaitingPairs();
    } catch (err) {
      this.logger.error('On-demand match failed', err);
    }
  }

  // ─── 超時 cron：每分鐘清掉 expired pair ────────────────────────────────────

  @Cron(CronExpression.EVERY_MINUTE)
  async expireOverduePairs() {
    // P3: 多實例下只讓一台執行；無 lock（測試 / 單實例）→ 直接跑。
    if (this.lock) {
      await this.lock.withLock(EXPIRE_LOCK_KEY, EXPIRE_LOCK_TTL_MS, () => this.doExpireOverduePairs());
    } else {
      await this.doExpireOverduePairs();
    }
  }

  /** 實際超時清理邏輯（與原 expireOverduePairs 內容相同） */
  async doExpireOverduePairs() {
    const now = new Date();
    const overdue = and(
      lt(mutualPairs.expiresAt, now),
      inArray(mutualPairs.status, ['matched', 'a_done', 'b_done']),
    );
    const candidates = await this.db.select({ id: mutualPairs.id }).from(mutualPairs).where(overdue);

    for (const { id } of candidates) {
      // 掃描後雙方可能已完成，或另一輪排程已處理。只有實際改成過期的配對才通知。
      const [p] = await this.db
        .update(mutualPairs)
        .set({ status: 'expired', updatedAt: now })
        .where(and(eq(mutualPairs.id, id), overdue))
        .returning({ id: mutualPairs.id, aUserId: mutualPairs.aUserId, bUserId: mutualPairs.bUserId });
      if (!p) continue;

      this.logger.warn(`Mutual pair expired: ${p.id}`);
      await this.notifyAfterCommit({
        userId: p.aUserId,
        title: '互惠配對超時',
        body: '配對期限已到，未解鎖回答。若問卷仍開放，可重新排隊。',
        metadata: { pairId: p.id },
      });
      if (p.bUserId) {
        await this.notifyAfterCommit({
          userId: p.bUserId,
          title: '互惠配對超時',
          body: '配對期限已到，未解鎖回答。若問卷仍開放，可重新排隊。',
          metadata: { pairId: p.id },
        });
      }
    }
  }
}
