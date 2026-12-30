import {settleCards} from '../deployment/scratch-pool';
import {memberMode} from '../deployment/member-mode';
import { retryDelay } from '../common/latency-budget';
import { runtime, timedRead } from '../common/runtime-signals';
import { auditHistory } from './audit-history';
import { SubmissionWindow } from './submission-window';
import { isContactField } from '../common/pii';
import { conversion, pauses } from '../growth/conversion';
import { pilotVisible } from './pilot-access';
import { recommend } from '../growth/recommendations';
import { lotteryTicket } from '../wallet/lottery-pool';
import { matchAudience, rewardFloor, type AudienceCriteria } from '../profile/eligibility';
import type { Area, Position } from '../profile/area';
import { recoveryScope, type ListInput } from './unfinished';
import { FillDraftStore, type FillCommand } from './fill-draft.store';
import { legacyEvidence } from '../db/preview-rewards';
import { Cron } from '@nestjs/schedule';
import { WorkQueue, type Job } from '../db/work-queue';
import { guestResponse } from '../wallet/reward-eligibility';
import { canReceive, releaseQuota } from './quota';
import { questionCoverage } from './question-coverage';
import { questionSummary } from './question-summary';
import { loadExportAnswers, reportQuestionLabel } from './export.service';
import { respondentRules } from './editor-skip';
import { respondentConfig } from '../surveys/respondent-config';
import { qualityQuestionIds, validateSubmission } from './validate-submission';
import { elapsedSeconds, startTimer, TIME_REVIEW, timingFlag } from './completion-time';
import { groupByQuestion, indexAnswers } from './answer-index';
import { responseScope } from './response-scope';
import { meetsQualityMinimum, qualityDistributionFor } from './quality-distribution';
import {
  Injectable,
  Inject,
  NotFoundException,
  ConflictException,
  PreconditionFailedException,
  ServiceUnavailableException,
  BadRequestException,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { eq, and, desc, sql, inArray, isNull } from 'drizzle-orm';
import { createHash } from 'crypto';
import { DB } from '../db';
import { straightLine, STRAIGHT_LINE } from './straight-line';
import type { AppDb, DbExecutor } from '../db';
import {
  surveys,
  surveyQuestions,
  questionOptions,
  surveyResponses,
  responseAnswers,
  transactions,
  respondentProfiles,
  respondentTags,
  users,
  surveyLogicRules,
} from '../db/schema';
import type { BehaviorLogDto, SubmitResponseDto } from './dto/submit-response.dto';
import { AntiCheatService } from './anti-cheat.service';
import { isProse, QualityAuditService } from './quality-audit.service';
import { ReputationService } from './reputation.service';
import { WalletService } from '../wallet/wallet.service';
import { CouponsService } from '../wallet/coupons.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SpinService } from '../spin/spin.service';
import { toCsvLine } from '../surveys/export/csv-util';
import { pseudonym, redactPii } from '../surveys/analysis/anonymizer';
import { redactPayload } from '../common/pii';
import { isBlankTextAnswer, privateField, redactExportAnswer } from './redact-export-answer';
import { CryptoService, looksEncryptedCipher } from '../common/crypto.service';
import { shuffleOptions, generateSeed, type ShuffleOption } from '../surveys/shuffle';
import { SurveyLotteryService } from '../surveys/survey-lottery.service';

const YES_NO_OPTIONS = [{ id: 'yes', label: '是' }, { id: 'no', label: '否' }];

// Yes/no answers use synthetic IDs and have no question_options rows.
function exportOptionLabels(options: { id: string; label: string }[]) {
  return new Map([...options, ...YES_NO_OPTIONS].map(o => [o.id, redactPii(o.label)]));
}

function creatorAnswer(answer: typeof responseAnswers.$inferSelect | undefined, labels: Map<string, string>, question: { type: string; title: string; config: unknown }): {
  value: string[] | string | number | null;
  otherText?: string;
} {
  if (!answer || isBlankTextAnswer(question, answer)) return { value: null };
  const { selectedOptionIds, textAnswer, ratingValue } = answer;
  const placeholder = privateField(question);
  if (placeholder) return { value: placeholder };
  if (Array.isArray(selectedOptionIds) && selectedOptionIds.length) {
    return {
      value: selectedOptionIds.map((id: string) => labels.get(id) ?? redactPii(id)),
      ...(textAnswer ? { otherText: redactExportAnswer(textAnswer) } : {}),
    };
  }
  if (textAnswer) return { value: redactExportAnswer(textAnswer, question) || null };
  return { value: ratingValue ?? null };
}

const SHARED_BROWSER_REVIEW = '同一問卷有多個帳號使用相同瀏覽器，請人工複核領獎資格';

type Preflight = {
  id: string | null; until: Date | string | null; reason: string | null;
  allowed: boolean; receipt: boolean; hour: number; day: number;
};
type ReceiptInput = {
  user:string;
  row:typeof surveyResponses.$inferInsert;
  answers:Omit<typeof responseAnswers.$inferInsert,'responseId'>[];
  expected:SubmitResponseDto['draft'];
};
class RetryIndividually extends Error {}

@Injectable()
export class ResponsesService {
  private readonly logger = new Logger(ResponsesService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly antiCheat: AntiCheatService,
    private readonly walletService: WalletService,
    private readonly coupons: CouponsService,
    private readonly notifications: NotificationsService,
    private readonly qualityAudit: QualityAuditService,
    private readonly reputation: ReputationService,
    private readonly spin: SpinService,
    private readonly crypto: CryptoService,
    @Optional() private readonly surveyLottery?: SurveyLotteryService,
    @Optional() private readonly jobs?: WorkQueue,
    @Optional() private readonly drafts?: FillDraftStore,
  ) {}

  // ─── 受試者：分類別計數（給 task list 的 filter UI 用） ────────────────────

  async getCategoryCounts(respondentId: string, position?: Position): Promise<Record<string, number>> {
    // Use the exact same eligibility rules as the task list.
    const counts: Record<string,number> = {};
    for (const s of await this.getAvailableSurveys(respondentId, undefined, position)) {
      const category = s.category ?? 'uncategorized';
      counts[category] = (counts[category] ?? 0) + 1;
    }
    return counts;
  }

  async audienceFilter(respondentId: string, position?: Position) {
    // 取出受試者 profile（用於媒合篩選）
    const profileRows = await this.db
      .select()
      .from(respondentProfiles)
      .where(eq(respondentProfiles.userId, respondentId))
      .limit(1);
    const profile = profileRows[0] ?? null;

    // Phase G.6: 取出受試者的興趣標籤 ids（用於 audience.requiredTagIds 過濾）
    const tagRows = profile
      ? await this.db
          .select({ tagId: respondentTags.tagId })
          .from(respondentTags)
          .where(eq(respondentTags.respondentProfileId, profile.id))
      : [];
    const profileTagIds = new Set(tagRows.map((r) => r.tagId));

    return (criteria: unknown, reward = 0) =>
      (!profile?.suspendedUntil || profile.suspendedUntil <= new Date()) &&
      (profile?.reputationScore ?? 60) >= rewardFloor(reward) &&
      (!criteria || matchAudience(criteria as AudienceCriteria,
        profile ?? { reputationScore: 0 }, profileTagIds, position));
  }

  private async assertAudience(criteria: unknown, member?: string, position?: Position, reward = 0) {
    const restricted = criteria && Object.values(criteria).some(v => Array.isArray(v) ? !!v.length : typeof v !== 'string' && !!v);
    if (!restricted && rewardFloor(reward) < (member ? 1 : 70)) return;
    if (!member) throw new ForbiddenException('此問卷限定符合條件的會員，請登入後開啟。');
    if (!(await this.audienceFilter(member, position))(criteria,reward)) {
      throw new ForbiddenException((criteria as Area | null)?.near
        ? '這份問卷有地區限制，請確認會員資料並在店家附近更新定位。'
        : '尚未符合問卷受眾條件，請確認個人資料與信譽分數。');
    }
  }

  async getRecommendedSurveys(user:string,category?:string,position?:Position) {
    return recommend(this.db, user, this.getAvailableSurveys(user, category, position));
  }

  async getAvailableSurveys(respondentId: string, category?: string, position?: Position) {
    const eligible = await this.audienceFilter(respondentId, position);
    // 抓所有 published 且未過期的問卷
    // Phase 7.6: 高獎勵優先（高信譽分受試者更傾向找好任務）
    // Phase B: mutual 問卷不該出現在標準任務市場(走 /mutual 配對機制)
    const allowedCategories = [
      'consumer', 'academic', 'wellness', 'workplace', 'lifestyle',
      'tech', 'social', 'education', 'finance', 'other',
    ] as const;
    type Cat = typeof allowedCategories[number];
    const normalizedCategory = category && (allowedCategories as readonly string[]).includes(category)
      ? (category as Cat)
      : undefined;

    const whereClause = normalizedCategory
      ? and(eq(surveys.status, 'published'), eq(surveys.type, 'standard'), eq(surveys.category, normalizedCategory))
      : and(eq(surveys.status, 'published'), eq(surveys.type, 'standard'));

    // Count questions only for candidates using survey_questions_survey_idx.
    // Filter receipts in SQL (unique survey_id + respondent_id), not by
    // loading a member's entire response history into application memory.
    const now = new Date();
    const allPublished = await this.db
      .select({
        id: surveys.id,
        title: surveys.title,
        description: surveys.description,
        category: surveys.category,
        cards: sql<number[]|null>`${surveys.theme}->'cards'`,
        rewardPoints: surveys.rewardPoints,
        rewardMode: surveys.rewardMode,
        lotteryCoinAmount: surveys.lotteryCoinAmount,
        lotteryPrize: surveys.lotteryPrize,
        lotteryWinnerCount: surveys.lotteryWinnerCount,
        lotteryDrawMode: surveys.lotteryDrawMode,
        lotteryDrawAt: surveys.lotteryDrawAt,
        targetCount: surveys.targetCount,
        completedCount: surveys.completedCount,
        expiresAt: surveys.expiresAt,
        audienceCriteria: surveys.audienceCriteria,
        isAnonymous: surveys.isAnonymous,
        publishedAt: surveys.publishedAt,
        // QUA-34: 加急等級（任務卡顯示「加急」徽章，提示較高獎勵/急件）
        deadlineTier: surveys.deadlineTier,
        // QUA-279: 封面圖片（任務列表卡片背景用）
        coverImageUrl: surveys.coverImageUrl,
        // 外部問卷連結 + 建立者預估分鐘數（任務卡顯示「外部問卷」徽章與填答時間）
        externalUrl: surveys.externalUrl,
        estimatedMinutes: surveys.estimatedMinutes,
        // 企業品牌問卷:1 分鐘填寫賺優惠券(tasks 頁淡金色分頁)
        isBrandSurvey: surveys.isBrandSurvey,
        couponBrand: surveys.couponBrand,
        couponTitle: surveys.couponTitle,
        couponExpiresAt: surveys.couponExpiresAt,
        questionCount: sql<number>`(SELECT count(*)::int FROM survey_questions q WHERE q.survey_id=surveys.id)`,
      })
      .from(surveys)
      .where(and(
        whereClause,
        canReceive,
        sql`NOT EXISTS (SELECT FROM survey_responses r WHERE r.survey_id=surveys.id
          AND r.respondent_id=${respondentId})`,
        pilotVisible(respondentId),
      ))
      .orderBy(desc(surveys.rewardPoints), desc(surveys.publishedAt));

    return allPublished.filter((s) => {
      // 受眾篩選
      return eligible(s.audienceCriteria, s.externalUrl ? 0 : s.rewardPoints);
    }).map(s => s.couponExpiresAt && s.couponExpiresAt <= now
      ? { ...s, couponTitle: null, couponBrand: null, isBrandSurvey: false }
      : s);
  }

  // ─── 受試者：取得公開問卷詳情（含題目）────────────────────────────────────

  async unfinished(input: ListInput, member?: string, visitor?: string) {
    return this.drafts?.list(input, member, visitor) ?? [];
  }

  async fillDraft(surveyId: string, input: FillCommand, respondentId?: string, header?: string, position?: Position) {
    if (!this.drafts?.enabled) throw new NotFoundException();
    const token = this.drafts.guest(surveyId, header ?? '');
    if (!respondentId && !this.drafts.validGuest(token)) throw new ForbiddenException();
    const form = await this.getPublicSurvey(surveyId, respondentId, token, position);
    if (!form.alreadySubmitted && !form.fillSync) throw new ForbiddenException();
    const saved = await this.drafts.run(form, respondentId ?? 'public:' + token, input);
    if (respondentId && input.op === 'save' && input.pendingItem && input.snapshot &&
        'revision' in saved && saved.revision === input.revision) {
      const field = form.questions.find(q => q.id === input.pendingItem);
      const flags = field?.config as {omitFromDraft?: boolean; isAttentionCheck?: boolean} | undefined;
      if (field?.isRequired && !flags?.omitFromDraft && !flags?.isAttentionCheck && !privateField(field)) {
        const hash = createHash('sha256').update(respondentId).digest('hex');
        pauses.remember([form.id, hash, input.revision].join(':'), field.id);
      }
    }
    return saved;
  }

  conversion(id:string, owner:string) {
    return conversion(this.db, id, owner);
  }

  async getPublicSurvey(surveyId: string, respondentId?: string, anonToken?: string, position?: Position) {
    if (anonToken && this.drafts?.enabled) anonToken = this.drafts.guest(surveyId, anonToken);
    const rows = await this.db
      .select()
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard'), inArray(surveys.status, ['published', 'closed']), pilotVisible(respondentId)))
      .limit(1);

    const survey = rows[0];
    if (!survey) throw new NotFoundException('問卷不存在或尚未上架');

    // 若受試者已填 → 告知（支援 authenticated respondentId 和 anonymous token）
    let alreadySubmitted = false;
    const resolvedRespondentId = respondentId ?? (anonToken
      ? await this.resolveAnonymousRespondentReadOnly(anonToken)
      : undefined);
    if (resolvedRespondentId) {
      const existing = await this.db
        .select({ id: surveyResponses.id })
        .from(surveyResponses)
        .where(
          and(
            eq(surveyResponses.surveyId, surveyId),
            eq(surveyResponses.respondentId, resolvedRespondentId),
          ),
        )
        .limit(1);
      alreadySubmitted = existing.length > 0;
    }

    // A lost acknowledgement on the last slot must be recoverable without
    // reopening the form or exposing closed questions to other visitors.
    if (!alreadySubmitted) await this.assertAudience(survey.audienceCriteria, respondentId, position, survey.externalUrl ? 0 : survey.rewardPoints);
    if (survey.status === 'closed' || (survey.expiresAt && survey.expiresAt <= new Date())
      || (survey.autoCloseAt && survey.autoCloseAt <= new Date())
      || survey.completedCount >= Math.min(survey.targetCount, survey.autoCloseAfterN ?? survey.targetCount)) {
      if (!alreadySubmitted) throw new NotFoundException('問卷不存在或尚未上架');
      return { id: survey.id, title: survey.title, alreadySubmitted: true, questions: [],
        ...(survey.isBrandSurvey ? {isBrandSurvey:true} : {}),
        rewardPoints: 0, isAnonymous: survey.isAnonymous };
    }

    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const options =
      qIds.length > 0
        ? await this.db
            .select()
            .from(questionOptions)
            .where(
              qIds.length === 1
                ? eq(questionOptions.questionId, qIds[0])
                : inArray(questionOptions.questionId, qIds),
            )
            .orderBy(questionOptions.sortOrder)
        : [];

    const optionsByQuestion = groupByQuestion(options);
    const logicRules = await this.db.select().from(surveyLogicRules)
      .where(eq(surveyLogicRules.surveyId, surveyId)).orderBy(surveyLogicRules.sortOrder);
    // QUA-204: Generate a preview seed so the frontend can shuffle consistently
    const previewSeed = generateSeed();
    // Bind local recovery to the respondent and the exact form. Random display
    // order, participant counts and timer rotation do not invalidate answers.
    const recoveryId = !survey.externalUrl && (respondentId || anonToken)
      ? recoveryScope(survey, respondentId ?? 'public:' + anonToken, questions, options, logicRules) : undefined;

    return {
      id: survey.id,
      title: survey.title,
      description: survey.description,
      rewardPoints: survey.rewardPoints,
      rewardMode: survey.rewardMode,
      isBrandSurvey: survey.isBrandSurvey,
      couponBrand: survey.couponBrand,
      couponTitle: survey.couponExpiresAt && survey.couponExpiresAt <= new Date() ? null : survey.couponTitle,
      couponExpiresAt: survey.couponExpiresAt,
      lotteryCoinAmount: survey.lotteryCoinAmount,
      lotteryPrize: survey.lotteryPrize,
      lotteryWinnerCount: survey.lotteryWinnerCount,
      lotteryDrawMode: survey.lotteryDrawMode,
      lotteryDrawAt: survey.lotteryDrawAt,
      lotteryTermsAcceptedAt: survey.lotteryTermsAcceptedAt,
      isAnonymous: survey.isAnonymous,
      theme: survey.theme,
      // 外部問卷：非空 → 填答頁改顯示「跳轉外部頁面」而非站內題目
      externalUrl: survey.externalUrl,
      estimatedMinutes: survey.estimatedMinutes,
      // 問卷歡迎頁橫幅圖（建立者上傳的封面圖，亦顯示於填答歡迎頁）
      coverImageUrl: survey.coverImageUrl,
      // 歡迎頁可插入的多張圖片（依序顯示於描述之後）
      welcomeImages: survey.welcomeImages ?? [],
      // 結束設定（感謝頁面）：完成填答後顯示的自訂內容
      thankYouMessage: survey.thankYouMessage ?? null,
      thankYouImages: survey.thankYouImages ?? [],
      thankYouRedirectUrl: survey.thankYouRedirectUrl ?? null,
      alreadySubmitted,
      recoveryId,
      fillSync: Boolean(this.drafts?.enabled && recoveryId && !alreadySubmitted &&
        (respondentId || (survey.rewardMode !== 'lottery' && this.drafts.validGuest(anonToken)))),
      startToken: survey.estimatedMinutes && !survey.externalUrl
        ? startTimer(surveyId, respondentId ?? 'public:' + (anonToken ?? '')) : undefined,
      randomizationSeed: previewSeed,
      logicRules: respondentRules(logicRules),
      questions: questions.map((q) => {
        const shuffleMode = ((q.config as Record<string, unknown> | null)?.shuffleOption as ShuffleOption) ?? 'none';
        const rawOptions = optionsByQuestion.get(q.id) ?? [];
        const shuffledOpts = shuffleOptions(rawOptions, shuffleMode, previewSeed);
        return {
          id: q.id,
          type: q.type,
          title: q.title,
          description: q.description,
          sortOrder: q.sortOrder,
          isRequired: q.isRequired,
          config: q.type === 'text' && isContactField(q.title)
            ? { ...respondentConfig(q.config), omitFromDraft: true }
            : respondentConfig(q.config),
          imageUrl: q.imageUrl,
          options: shuffledOpts,
        };
      }),
    };
  }

  // ─── 受試者：提交填答 ────────────────────────────────────────────────────

  // Only share outstanding reads. Never cache a completed form or a respondent's access decision.
  private readonly formsLoading = new Map<string, ReturnType<ResponsesService['readSubmissionForm']>>();
  private readonly submitting = new Map<string, Promise<boolean>>();

  private async readSubmissionForm(surveyId: string) {
    const [survey] = await this.db
      .select({
        id: surveys.id,
        status: surveys.status,
        expiresAt: surveys.expiresAt,
        audienceCriteria: surveys.audienceCriteria,
        estimatedMinutes: surveys.estimatedMinutes,
        externalUrl: surveys.externalUrl,
        title: surveys.title,
        targetCount: surveys.targetCount,
        completedCount: surveys.completedCount,
        surveyorId: surveys.surveyorId,
        hasCards: sql<boolean>`coalesce(${surveys.theme}->'cards' IS NOT NULL,false)`,
        rewardPoints: surveys.rewardPoints,
        isBrandSurvey: surveys.isBrandSurvey,
        rewardMode: surveys.rewardMode,
        lotteryCoinAmount: surveys.lotteryCoinAmount,
        lotteryPrize: surveys.lotteryPrize,
        lotteryDrawMode: surveys.lotteryDrawMode,
      })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);

    if (!survey) throw new NotFoundException('問卷不存在');
    const [surveyQRows, logicRuleRows] = await Promise.all([
      this.db.select().from(surveyQuestions)
        .where(eq(surveyQuestions.surveyId, surveyId)).orderBy(surveyQuestions.sortOrder),
      this.db.select().from(surveyLogicRules)
        .where(eq(surveyLogicRules.surveyId, surveyId)).orderBy(surveyLogicRules.sortOrder),
    ]);
    const ids = surveyQRows.map(q => q.id);
    const options = ids.length ? await this.db.select().from(questionOptions)
      .where(inArray(questionOptions.questionId, ids))
      .orderBy(questionOptions.sortOrder, questionOptions.id) : [];
    return { survey, surveyQRows, logicRuleRows, options };
  }

  private submissionForm(surveyId: string) {
    const current = this.formsLoading.get(surveyId);
    if (current) return current;
    const read = this.readSubmissionForm(surveyId).finally(() => this.formsLoading.delete(surveyId));
    this.formsLoading.set(surveyId, read);
    return read;
  }

  async submitResponse(surveyId: string, respondentId: string, dto: SubmitResponseDto, timerSubject = respondentId, position?: Position) {
    const key = surveyId + ':' + respondentId;
    const pending = this.submitting.get(key);
    // Only a committed response can turn a racing retry into a conflict.
    if (pending && await pending) throw new ConflictException('您已填寫過此問卷');
    const save = this.saveResponse(surveyId, respondentId, dto, timerSubject, position);
    const started = performance.now();
    const committed = save.then(() => true, () => false);
    this.submitting.set(key, committed);
    try {
      const saved = await save;
      runtime.submission(performance.now() - started);
      return saved;
    } finally {
      if (this.submitting.get(key) === committed) this.submitting.delete(key);
    }
  }

  private async saveResponse(surveyId: string, respondentId: string, dto: SubmitResponseDto, timerSubject: string, position?: Position) {
    const [{ survey, surveyQRows, logicRuleRows, options }] = await Promise.all([
      this.submissionForm(surveyId),
      this.assertCanSubmit(surveyId, respondentId, timerSubject),
    ]);
    if (survey.expiresAt && survey.expiresAt <= new Date()) throw new BadRequestException('問卷已截止，不再開放填答');
    await this.assertAudience(survey.audienceCriteria, timerSubject.startsWith('public:') ? undefined : respondentId, position, survey.externalUrl ? 0 : survey.rewardPoints);
    if (this.drafts?.enabled && dto.draft &&
        recoveryScope(survey, timerSubject, surveyQRows, options, logicRuleRows) !== dto.draft.scope) {
      throw new PreconditionFailedException('問卷已變更，請重新整理。');
    }

    if (survey.status !== 'published') throw new BadRequestException('此問卷目前不開放填答');
    if (survey.completedCount >= survey.targetCount) throw new BadRequestException('此問卷已達配額');

    const rewarded = survey.hasCards || survey.rewardPoints > 0 || survey.rewardMode === 'lottery' || survey.isBrandSurvey;
    if (rewarded && respondentId === survey.surveyorId) {
      throw new ForbiddenException('發卷人無法填答自己的獎勵問卷，請使用問卷預覽');
    }
    const reviewId = rewarded && !timerSubject.startsWith('public:') ? dto.fingerprintId : undefined;

    if (survey.externalUrl) throw new BadRequestException('外部問卷請至指定網站填答，無法在站內領獎');

    // ── 3. 計算填答時間 ──────────────────────────────────────────────────────
    const now = new Date();
    let fillDurationSeconds: number | null = null;
    const baseline = survey.estimatedMinutes;
    if (baseline) {
      fillDurationSeconds = elapsedSeconds(surveyId, timerSubject, dto.startToken, now.getTime());
    } else if (dto.startedAt) {
      const started = new Date(dto.startedAt);
      fillDurationSeconds = Math.round((now.getTime() - started.getTime()) / 1000);
    }

    // ── 4. 反作弊評估 + 驗證答案歸屬 ────────────────────────────────────────
    const { questionsById, visibleIds, visibleAnswers, optionOrder } =
      await validateSubmission(this.db, surveyQRows, dto.answers, options);

    // ── 4.5 QUA-204: Accept randomizationSeed from client for reproducibility ─
    const randomizationSeed = dto.randomizationSeed ?? generateSeed();

    dto.answers = await visibleAnswers(logicRuleRows);

    const scored = qualityQuestionIds(surveyQRows, visibleIds, dto.answers);
    if (!scored.size) throw new BadRequestException('請至少回答一題再送出');
    const qualityAnswers = dto.answers.filter(a => scored.has(a.questionId)).map(answer => {
      const question = questionsById.get(answer.questionId)!;
      return question.type === 'matrix' || (question.type === 'text' && !isProse(question))
        ? { ...answer, textAnswer: undefined }
        : answer;
    });
    const antiCheatResult = this.antiCheat.evaluate(
      qualityAnswers,
      scored.size,
      fillDurationSeconds,
      dto.behaviorLog,
    );

    // 機器人 / 爬蟲偵測：短時間內多筆極快填答 → 暫時封禁並擋下本次提交
    const banned = await this.detectBotBurstAndBan(respondentId, antiCheatResult.score);
    if (banned) {
      throw new BadRequestException('系統偵測到疑似自動化快速填答，已暫停您的填答 24 小時以維護問卷品質。');
    }

    // 極度可疑（score >= 80）→ 直接標記 rejected，不計入配額
    // Phase 1: openText 字數 > 10 時先進 pending_review（待人工覆核，不先發獎勵）
    const hasOpenTextOverThreshold = qualityAnswers.some(
      (a) => typeof a.textAnswer === 'string' && a.textAnswer.trim().length > 10,
    );
    const timeFlag = baseline ? timingFlag(baseline, fillDurationSeconds, scored.size, surveyQRows.length) : null;
    if (timeFlag) antiCheatResult.flags.push(timeFlag);
    const patterned = straightLine(questionsById, dto.answers.filter(a => scored.has(a.questionId)), optionOrder);
    if (patterned) antiCheatResult.flags.push(STRAIGHT_LINE);
    let sharedBrowser = false;
    let finalStatus: 'submitted' | 'pending_review' | 'rejected' = antiCheatResult.score >= 80
      ? 'rejected'
      : timeFlag || patterned || hasOpenTextOverThreshold
        ? 'pending_review'
        : 'submitted';

    // ── 5+6. 建立 response 記錄 + 寫入答案（atomic: 避免 orphaned response）──────
    const row: typeof surveyResponses.$inferInsert = {
      surveyId,
      respondentId,
      status: finalStatus,
      submittedAt: now,
      startedAt:
        baseline && fillDurationSeconds !== null
          ? new Date(now.getTime() - fillDurationSeconds * 1000)
          : undefined,
      fillDurationSeconds,
      antiCheatScore: antiCheatResult.score,
      randomizationSeed,
      fingerprintId: reviewId ?? null,
      behaviorLog: dto.behaviorLog ?? null,
      suspiciousFlags: antiCheatResult.flags.length ? antiCheatResult.flags : null,
    };
    const answers = dto.answers.map((a) => {
      const config = questionsById.get(a.questionId)?.config as { encrypted?: boolean; variant?:string } | null;
      return {
        surveyId,
        questionId: a.questionId,
        textAnswer:
          a.textAnswer && (config?.encrypted === true || config?.variant === 'attachment') ? this.crypto.encrypt(a.textAnswer) : a.textAnswer,
        selectedOptionIds: a.selectedOptionIds ?? null,
        ratingValue: a.ratingValue,
      };
    });
    // One unit covers a short form. Bound JSON work on long forms and
    // attachments; a submission larger than the window uses its own transaction.
    const units = Math.ceil(answers.reduce((size, a) => size + 256 + 40 * (a.selectedOptionIds?.length ?? 0)
      + 3 * (a.textAnswer?.length ?? 0), 0) / 8192);
    const batched =
      this.jobs?.enabled && timerSubject === respondentId && finalStatus === 'submitted'
        ? await this.receipts.schedule(surveyId, { user: respondentId, row, answers, expected: dto.draft }, units)
        : undefined;
    if (batched === null) throw new ConflictException('您已填寫過此問卷');
    const responseId =
      batched ??
      (await this.db.transaction(async (tx) => {
        // Serialize the final quota check across different surveys submitted by this account.
        const shared = await this.checkSubmissionLimits(tx, respondentId, surveyId, reviewId);
        if (shared && finalStatus !== 'rejected') {
          sharedBrowser = true;
          antiCheatResult.flags.push(SHARED_BROWSER_REVIEW);
          finalStatus = 'pending_review';
        }
        // Claim the respondent first, so a duplicate racing for the last slot also gets 409.
        const [inserted] = await tx
          .insert(surveyResponses)
          .values({
            ...row,
            status: finalStatus,
            suspiciousFlags: antiCheatResult.flags.length ? antiCheatResult.flags : null,
          })
          .onConflictDoNothing({ target: [surveyResponses.surveyId, surveyResponses.respondentId] })
          .returning({ id: surveyResponses.id });
        if (!inserted) throw new ConflictException('您已填寫過此問卷');
        if (finalStatus === 'rejected')
          await ReputationService.recordRejection(tx, respondentId, inserted.id);
        await this.drafts?.finish(tx, surveyId, timerSubject, dto.draft);

        await tx.insert(responseAnswers).values(answers.map((a) => ({ ...a, responseId: inserted.id })));
        await this.jobs?.enqueue(tx, 'audit', inserted.id);

        // Take the hot row lock last. A lost quota race rolls back answers, draft and job too.
        if (finalStatus === 'submitted') {
          const quota = await this.reserveQuota(tx, surveyId, 1, timerSubject);
          if (!quota) throw new BadRequestException('此問卷已達配額或不再開放填答');
        } else {
          const [open] = await tx
            .select({ id: surveys.id })
            .from(surveys)
            .where(and(eq(surveys.id, surveyId), canReceive, pilotVisible(timerSubject)))
            .for('share');
          if (!open) throw new BadRequestException('此問卷已達配額或不再開放填答');
        }
        return inserted.id;
      }));

    // ── 6.5 Quality Audit Pipeline（fire-and-forget，不卡住 submit 回應）────────
    // 配額先原子保留，但發獎與通知統一等品質審核通過後執行。
    if (this.jobs?.enabled) void this.drainAudits();
    else void this.runQualityAuditAsync(responseId, {
      fillDurationSeconds,
      windowSwitchCount: dto.behaviorLog?.windowSwitchCount,
      pasteEventCount: dto.behaviorLog?.pasteEventCount,
      totalKeystrokes: dto.behaviorLog?.totalKeystrokes,
      perQuestionTimes: dto.behaviorLog
        ? Object.fromEntries(
            Object.entries(dto.behaviorLog.perQuestionTimeMs).map(([k, v]) => [k, v / 1000]),
          )
        : undefined,
    }).catch(() => this.logger.warn(`Audit queued for manual retry: ${responseId}`));

    const guest = timerSubject.startsWith('public:');
    if (finalStatus === 'pending_review') {
      const review = timeFlag || patterned || sharedBrowser ? '正在進行人工複核' : '正在進行品質審核';
      const reward = survey.rewardMode === 'lottery'
        ? '，通過後會取得抽獎資格'
        : survey.rewardPoints > 0 ? (guest ? '，訪客填答不發放獎勵' : '，通過後會發放獎勵') : '';
      return {
        message: `已收到填答，${review}${reward}。`,
        responseId,
        flagged: true,
      };
    }

    if (finalStatus === 'rejected') {
      return {
        message: '您的填答已記錄，但系統偵測到異常，請確保認真作答。',
        responseId,
        flagged: true,
      };
    }

    return {
      message: survey.rewardMode === 'lottery'
        ? `填答已送出，品質審核通過後會取得「${survey.lotteryPrize}」抽獎資格。`
        : survey.rewardPoints > 0
          ? (guest ? '填答已送出，訪客填答不發放獎勵。' : '填答已送出，品質審核通過後會發放獎勵。')
          : '填答已送出，正在進行品質審核。',
      responseId,
      flagged: false,
    };
  }

  async submitPublicResponse(surveyId: string, dto: SubmitResponseDto, anonToken?: string) {
    const [survey] = await this.db
      .select({ rewardMode: surveys.rewardMode })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard'), pilotVisible()))
      .limit(1);
    if (!survey) throw new NotFoundException('問卷不存在或尚未上架');
    if (survey.rewardMode === 'lottery') {
      throw new BadRequestException('抽獎問卷請登入後填答，以便接收開獎通知');
    }
    const raw = (anonToken ?? '').trim();
    const token = this.drafts?.enabled ? this.drafts.guest(surveyId, raw) : raw;
    if (!token) {
      throw new BadRequestException('Missing x-anon-token');
    }
    const respondentId = await this.resolveAnonymousRespondent(token);
    return this.submitResponse(surveyId, respondentId, dto, 'public:' + token);
  }

  // A lost response may be checked even if the last slot closed the survey.
  // No new guest, timer, journey, answer, title or reward information is created.
  async receipt(id: string, member?: string, guest?: string) {
    let respondent = member;
    if (!respondent) {
      if (!guest || !this.drafts?.enabled) throw new ForbiddenException();
      const token = this.drafts.guest(id, guest);
      if (!this.drafts.validGuest(token)) throw new ForbiddenException();
      respondent = await this.resolveAnonymousRespondentReadOnly(token);
    }
    if (!respondent) return { submitted: false };
    const result = await this.db.execute(sql`SELECT 1 FROM survey_responses r
      WHERE r.survey_id=${id}::uuid AND r.respondent_id=${respondent}::uuid
      AND r.status<>'in_progress' AND ${pilotVisible(member, sql`r.survey_id`)} LIMIT 1`);
    return { submitted: result.rows.length === 1 };
  }

  private async resolveAnonymousRespondentReadOnly(token: string): Promise<string | undefined> {
    const digest = createHash('sha256').update(token).digest('hex');
    const email = `anon+${digest.slice(0, 24)}@guest.quanwen.local`;
    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return existing[0]?.id;
  }

  private async resolveAnonymousRespondent(token: string): Promise<string> {
    const digest = createHash('sha256').update(token).digest('hex');
    const email = `anon+${digest.slice(0, 24)}@guest.quanwen.local`;

    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing[0]) return existing[0].id;

    const created = await this.db
      .insert(users)
      .values({
        email,
        role: 'respondent',
        displayName: `guest-${digest.slice(0, 8)}`,
        emailVerified: false,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    // Another tab may have created this guest after the initial lookup.
    const id = created[0]?.id ?? await this.resolveAnonymousRespondentReadOnly(token);
    if (!id) throw new BadRequestException('無法確認訪客身分，請重新送出');
    return id;
  }

  // ─── Quality Audit Pipeline 觸發（fire-and-forget）─────────────────────

  private async runQualityAuditAsync(
    responseId: string,
    behavior: {
      fillDurationSeconds: number | null;
      windowSwitchCount?: number;
      pasteEventCount?: number;
      totalKeystrokes?: number;
      perQuestionTimes?: Record<string, number>;
    },
    force = false,
    job?: Job,
  ): Promise<boolean> {
    try {
      const [previous] = await this.db
        .select({
          guest: guestResponse,
          status: surveyResponses.status,
          surveyId: surveyResponses.surveyId,
          respondentId: surveyResponses.respondentId,
          surveyorId: surveys.surveyorId,
          title: surveys.title,
          targetCount: surveys.targetCount,
          completedCount: surveys.completedCount,
          rewardPoints: surveys.rewardPoints,
          rewardMode: surveys.rewardMode,
          lotteryDrawMode: surveys.lotteryDrawMode,
          lotteryCoinAmount: surveys.lotteryCoinAmount,
          lotteryPrize: surveys.lotteryPrize,
          lotteryDrawnAt: surveys.lotteryDrawnAt,
          isBrandSurvey: surveys.isBrandSurvey,
          couponBrand: surveys.couponBrand,
          couponTitle: surveys.couponTitle,
          couponCode: surveys.couponCode,
          couponExpiresAt: surveys.couponExpiresAt,
          qualityScore: surveyResponses.qualityScore,
          approved: sql<boolean>`${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb`,
          suspiciousFlags: surveyResponses.suspiciousFlags,
        })
        .from(surveyResponses)
        .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
        .where(eq(surveyResponses.id, responseId))
        .limit(1);
      if (!previous) throw new NotFoundException('填答不存在');
      if (job && (previous.approved || previous.status === 'rewarded' || previous.status === 'in_progress'
        || ((previous.status === 'submitted' || !force) && previous.qualityScore !== null)
        || (previous.status === 'rejected' && (force || (Array.isArray(previous.suspiciousFlags)
          && previous.suspiciousFlags.some(f => typeof f === 'string' && f.startsWith('人工複核：'))))))) return false;
      if (force && previous.status === 'rejected') throw new ConflictException('已拒絕的填答請走申訴流程');
      const breakdown = await this.qualityAudit.audit(responseId, behavior, { force });
      if (job && breakdown.llmUnavailable && job.attempts < 3) {
        throw new ServiceUnavailableException('AI 審核等待重試');
      }
      // Do not hold a database lock during scoring. A concurrent audit or a manual
      // decision may have changed this response while we waited for the result.
      const applied = await this.db.transaction(async tx => {
        const [current] = await tx.select({
          status: surveyResponses.status, qualityScore: surveyResponses.qualityScore,
          manuallyApproved: sql<boolean>`${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb`,
        }).from(surveyResponses).where(eq(surveyResponses.id, responseId)).for('update');
        if (!current || current.status !== previous.status || current.qualityScore !== previous.qualityScore) return null;

        if (job) {
          const lock = await tx.execute(sql`SELECT 1 FROM recovery_jobs
            WHERE kind='audit' AND ref=${responseId} AND lease=${job.lease}::uuid FOR UPDATE`);
          if (!lock.rows.length || current.manuallyApproved) return null;
        }
        // A retry can fill in a missing score, but cannot replay or reverse a manual decision.
        const [paid] = previous.rewardMode === 'fixed' && previous.rewardPoints > 0
          ? await tx.select({ id: transactions.id }).from(transactions).where(and(
            eq(transactions.relatedResponseId, responseId), eq(transactions.type, 'reward_in'),
            eq(transactions.status, 'success'),
          )).limit(1) : [];
        const [locked] = previous.rewardMode === 'lottery'
          ? await tx.select({ drawn: surveys.lotteryDrawnAt }).from(surveys)
            .where(eq(surveys.id, previous.surveyId)).for('update') : [];
        if (current.manuallyApproved || paid || current.status === 'rewarded' || locked?.drawn) {
          await tx.update(surveyResponses).set({
            qualityScore: breakdown.finalScore,
            qualityBreakdown: auditHistory(breakdown),
          }).where(eq(surveyResponses.id, responseId));
          return { newStatus: current.status, promotedAcceptedCount: null, scoreOnly: true };
        }

        let newStatus: 'rejected' | 'pending_review' | 'submitted' = breakdown.status === 'rejected'
          ? 'rejected'
          : breakdown.status === 'suspicious'
            ? 'pending_review'
            : 'submitted';
        // An immediate anti-cheat rejection cannot be promoted by background scoring.
        if (previous.status === 'rejected') newStatus = 'rejected';
        // Automated scoring cannot clear a manual review for timing or shared devices.
        if (previous.status === 'pending_review' && Array.isArray(previous.suspiciousFlags)
          && previous.suspiciousFlags.some(flag => typeof flag === 'string' && (flag.startsWith(TIME_REVIEW) || flag === STRAIGHT_LINE || flag === SHARED_BROWSER_REVIEW))
          && newStatus === 'submitted') {
          newStatus = 'pending_review';
        }
        let promotedAcceptedCount: number | null = null;
        if (
          !['submitted', 'rewarded'].includes(previous.status)
          && newStatus === 'submitted'
        ) {
          const [quota] = await tx
            .update(surveys)
            .set({ completedCount: sql`${surveys.completedCount} + 1` })
            .where(and(
              eq(surveys.id, previous.surveyId),
              canReceive,
            ))
            .returning({ completedCount: surveys.completedCount, targetCount: surveys.targetCount });
          if (!quota) {
            newStatus = 'pending_review';
          } else {
            promotedAcceptedCount = quota.completedCount;
            if (quota.completedCount >= quota.targetCount) {
              await tx
                .update(surveys)
                .set({ status: 'closed' })
                .where(eq(surveys.id, previous.surveyId));
            }
          }
        }
        await tx
          .update(surveyResponses)
          .set({
            qualityScore: breakdown.finalScore,
            qualityBreakdown: auditHistory(breakdown, previous.status === 'rejected'),
            status: newStatus,
          })
          .where(eq(surveyResponses.id, responseId));

        const hold = newStatus === 'rejected' && previous.status !== 'rejected'
          && await ReputationService.recordRejection(tx,previous.respondentId,responseId);
        if (newStatus === 'submitted' && previous.rewardMode === 'fixed'
          && previous.rewardPoints > 0 && !previous.guest) {
          await this.jobs?.enqueue(tx, 'reward', responseId, 60);
        }

        let closedCount: number | undefined;
        if (
          ['submitted', 'rewarded'].includes(previous.status)
          && newStatus !== 'submitted'
          && (previous.rewardMode !== 'lottery' || !previous.lotteryDrawnAt)
        ) {
          const [updated] = await tx
            .update(surveys)
            .set(releaseQuota)
            .where(and(
              eq(surveys.id, previous.surveyId),
              previous.rewardMode === 'lottery' ? isNull(surveys.lotteryDrawnAt) : undefined,
            )).returning({ status: surveys.status, completed: surveys.completedCount });
          if (updated?.status === 'closed' && previous.rewardMode === 'fixed') closedCount = updated.completed;
        }

        return { newStatus, promotedAcceptedCount, scoreOnly: false, closedCount, hold };
      });
      if (!applied) return false;
      const { newStatus, promotedAcceptedCount } = applied;
      if (applied.closedCount !== undefined && previous.rewardPoints > 0) {
        await this.walletService.unlockSurveyBudget(previous.surveyorId, previous.surveyId, applied.closedCount);
      }

      if (
        !applied.scoreOnly && ['submitted', 'rewarded'].includes(newStatus)
        && (
          promotedAcceptedCount !== null
          || (['submitted', 'rewarded'].includes(previous.status) && previous.qualityScore === null)
        )
      ) {
        await this.handleAcceptedResponseAfterAudit(
          previous,
          responseId,
          promotedAcceptedCount ?? previous.completedCount,
        );
      }

      // 轉盤次數：完成填答即 +1（只有被判 rejected 不給）。
      // 之前只有過審（submitted/rewarded）才給，灰區 pending_review 的填答者
      // 明明認真填完卻拿不到轉盤，與指南「每完成一份問卷 +1 次轉盤」不符。
      // previous.qualityScore === null 守衛確保只在「首次審核」發放（re-audit 不重複給）。
      if (
        !memberMode() && !previous.guest && previous.qualityScore === null
        && newStatus !== 'rejected'
        && breakdown.status !== 'rejected'
      ) {
        this.spin
          .grantChance(previous.respondentId, 1, '完成填答')
          .catch(() =>
            this.logger.error(`轉盤次數發放失敗 respondentId=${previous.respondentId}`),
          );
      }

      // 被 reject 時把預算退回給問券方（如果之前有預扣）+ 通知受試者 + 扣信譽分
      if (!applied.scoreOnly && breakdown.status === 'rejected' && (previous.status !== 'rejected' || previous.qualityScore === null)) {
        const respRows = await this.db
          .select({ respondentId: surveyResponses.respondentId, surveyId: surveyResponses.surveyId })
          .from(surveyResponses)
          .where(eq(surveyResponses.id, responseId))
          .limit(1);
        const r = respRows[0];
        if (r) {
          await this.notifications.create({
            userId: r.respondentId,
            type: 'system',
            title: '填答未通過品質審核',
            body: '綜合品質分 ' + breakdown.finalScore + ' / 100。請至填答紀錄查看扣分明細。如有疑問，可申請人工複審。',
            metadata: { responseId, finalScore: breakdown.finalScore },
          });
          if (applied.hold) await this.notifications.create({
            userId:r.respondentId,type:'system',title:'帳號暫停接案 7 天',
            body:'您最近 3 次填答品質都未通過。系統暫停您接案 7 天，期間您仍可申訴。',
            metadata:{suspendedUntil:applied.hold.toISOString()},
          });
        }
      }
      this.logger.log(`Quality audit ${responseId}: ${breakdown.finalScore} (${breakdown.status})`);
      return true;
    } catch (err) {
      if (err instanceof ConflictException || err instanceof NotFoundException || err instanceof ServiceUnavailableException) throw err;
      this.logger.error(`Quality audit failed for ${responseId}`);
      throw new ServiceUnavailableException('品質審核未完成，請稍後重試');
    }
  }

  private async handleAcceptedResponseAfterAudit(
    survey: {
      guest: boolean;
      surveyId: string;
      respondentId: string;
      surveyorId: string;
      title: string;
      targetCount: number;
      rewardPoints: number;
      rewardMode: string;
      lotteryDrawMode: string | null;
      lotteryCoinAmount?: number | null;
      lotteryPrize?: string | null;
      isBrandSurvey?: boolean;
      couponBrand?: string | null;
      couponTitle?: string | null;
      couponCode?: string | null;
      couponExpiresAt?: Date | null;
    },
    responseId: string,
    acceptedCount: number,
  ): Promise<void> {
    if (acceptedCount >= survey.targetCount && survey.rewardMode === 'lottery' && survey.lotteryDrawMode === 'when_full') {
      this.surveyLottery
        ?.draw(survey.surveyId)
        .catch(() =>
          this.logger.error(`問卷抽獎失敗 surveyId=${survey.surveyId}`),
        );
    }
    await this.updateRespondentStats(survey.respondentId);
    // 轉盤次數已改在「首次審核完成（非 rejected）」時統一發放（見 applyAudit 後的區塊），
    // 此處不再發放，避免 pending_review → 人工核准 路徑重複 +1。
    // 企業品牌問卷:審核通過發優惠券到優惠券夾(同一 response 冪等)
    if (!survey.guest && survey.isBrandSurvey && survey.couponTitle) {
      await this.coupons.issueForResponse({
          userId: survey.respondentId,
          surveyId: survey.surveyId,
          responseId,
          brandName: survey.couponBrand ?? null,
          title: survey.couponTitle,
          expiresAt: survey.couponExpiresAt ?? null,
        });
    }
    if (!survey.guest) await settleCards(this.db,survey.surveyId).catch(()=>this.logger.warn("刮刮卡待重試"));
    if (survey.guest && survey.rewardPoints > 0) {
      await this.walletService.unlockSurveyBudget(survey.surveyorId, survey.surveyId);
    } else if (survey.rewardMode === 'fixed' && survey.rewardPoints > 0) {
      await this.walletService
        .issueReward({
          surveyId: survey.surveyId,
          responseId,
          respondentId: survey.respondentId,
          surveyorId: survey.surveyorId,
          rewardAmount: survey.rewardPoints,
        })
        .catch(() =>
          this.logger.error(`獎勵發放失敗 responseId=${responseId}`),
        );
    }
    this.notifications
      .create({
        userId: survey.surveyorId,
        type: 'new_response',
        title: '有新的問卷填答',
        body: `您的問卷「${survey.title}」收到一份新填答（累計 ${acceptedCount} / ${survey.targetCount} 份）`,
        metadata: { surveyId: survey.surveyId, responseId },
      })
      .catch(() =>
        this.logger.error(`new_response 通知失敗 surveyId=${survey.surveyId}`),
      );
    if (survey.rewardMode === 'lottery') {
      this.notifications
        .create({
          userId: survey.respondentId,
          type: 'system',
          title: '抽獎資格已確認',
          body: `您已取得問卷「${survey.title}」的抽獎資格${survey.lotteryPrize ? `：「${survey.lotteryPrize}」` : ''}。開獎後系統會通知您是否中獎。`,
          metadata: { surveyId: survey.surveyId, responseId, lottery: true },
        })
        .catch(() =>
          this.logger.error(`lottery eligibility 通知失敗 respondentId=${survey.respondentId}`),
        );
    } else if (!survey.guest) {
      this.notifications
        .sendRespondentThankYou(survey.respondentId, survey.title, survey.rewardPoints)
        .catch(() =>
          this.logger.error(`thank-you email 失敗 respondentId=${survey.respondentId}`),
        );
    }

    const milestones = [50, 100, 500, 1000] as const;
    const hitMilestone = milestones.find((milestone) => acceptedCount === milestone);
    if (hitMilestone) {
      this.notifications
        .create({
          userId: survey.surveyorId,
          type: 'response_milestone',
          title: `里程碑達成！您的問卷已收到 ${hitMilestone} 份填答 🎉`,
          body: `恭喜！您的問卷「${survey.title}」已累計收到 ${hitMilestone} 份填答。${
            hitMilestone >= 500
              ? '您正在收集大量有價值的數據，繼續加油！'
              : '持續收集更多回覆，讓數據更有代表性。'
          }`,
          metadata: { surveyId: survey.surveyId, milestone: hitMilestone, completedCount: acceptedCount, targetCount: survey.targetCount },
        })
        .catch(() =>
          this.logger.error(`milestone 通知失敗 surveyId=${survey.surveyId} milestone=${hitMilestone}`),
        );
    }
  }

  private draining = false;

  onApplicationBootstrap() {
    void this.drainAudits();
  }

  @Cron('*/10 * * * * *')
  async drainAudits() {
    if (!this.jobs?.enabled || this.draining) return;
    this.draining = true;
    try {
      for (let i = 0; i < 10; i++) {
        const job = await this.jobs.claim('audit');
        if (!job) return;
        try {
          // A restart can kill the worker before its catch handler runs.
          // Bound attempts on the durable counter even for repeated crashes.
          if (job.attempts > 3) {
            await this.deferForManualReview(job);
            continue;
          }
          const result = await this.retryQualityAudit(job.ref, job);
          const [row] = await this.db.select({
            unavailable: sql<boolean>`${surveyResponses.qualityBreakdown} @> '{"llmUnavailable":true}'::jsonb`,
            status: surveyResponses.status,
          }).from(surveyResponses).where(eq(surveyResponses.id, job.ref));
          const manual = !!row?.unavailable && row.status === 'pending_review';
          await this.jobs.finish(job, manual ? 'model_unavailable' : result.applied ? 'reviewed' : 'unchanged', undefined, manual);
        } catch (error) {
          if (error instanceof NotFoundException) {
            await this.jobs.finish(job, 'deleted');
          } else {
            const delay = retryDelay(job.attempts);
            if (delay === null) await this.deferForManualReview(job);
            else await this.jobs.finish(job, 'retry', delay);
          }
        }
      }
      // Yield to incoming requests between full batches without waiting up
      // to another ten seconds. The database lease still serializes AI calls.
      setImmediate(() => void this.drainAudits()).unref();
    } catch {
      this.logger.error('審核排程暫停，將重新接手逾時工作');
    } finally {
      this.draining = false;
    }
  }

  // Release a provisional slot only when the response is still unscored.
  // Keep the same lock order as scoring: response, lease, survey.
  private async deferForManualReview(job: Job) {
    await this.db.transaction(async tx => {
      const [row] = await tx.select({
        status: surveyResponses.status, surveyId: surveyResponses.surveyId,
        score: surveyResponses.qualityScore,
        approved: sql<boolean>`${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb`,
      }).from(surveyResponses).where(eq(surveyResponses.id, job.ref)).for('update');
      const provisional = row?.status === 'submitted' && row.score === null && !row.approved;
      const manual = provisional || row?.status === 'pending_review';
      const lock = await tx.execute(sql`UPDATE recovery_jobs SET state=${manual ? 'manual' : 'done'},
        reason=${manual ? 'check_response' : 'unchanged'}, lease=NULL, updated_at=now()
        WHERE kind='audit' AND ref=${job.ref} AND lease=${job.lease}::uuid RETURNING ref`);
      if (!lock.rows.length || !provisional) return;
      const released = await tx.update(surveys).set(releaseQuota)
        .where(and(eq(surveys.id, row.surveyId), isNull(surveys.lotteryDrawnAt))).returning({ id: surveys.id });
      if (released.length) {
        await tx.update(surveyResponses).set({ status: 'pending_review' }).where(eq(surveyResponses.id, job.ref));
      }
    });
  }

  get queueEnabled() { return !!this.jobs?.enabled; }

  async reviewOperations() {
    if (!this.queueEnabled) return null;
    const [queue] = (await this.db.execute(sql`SELECT
        count(*) FILTER (WHERE state='ready' AND attempts=0)::int AS waiting,
        count(*) FILTER (WHERE state='running')::int AS running,
        count(*) FILTER (WHERE state='ready' AND attempts>0)::int AS retrying,
        count(*) FILTER (WHERE state='manual' AND r.status='pending_review')::int AS manual
      FROM recovery_jobs j JOIN survey_responses r ON r.id::text=j.ref
      WHERE kind='audit' AND state<>'done'`)).rows;
    const models = (await this.db.execute(sql`SELECT model, count(*)::int AS calls,
        count(*) FILTER (WHERE error_kind IS NULL)::int AS successful,
        round(avg(latency_ms))::int AS latency
      FROM zai_call_log WHERE created_at >= now() - interval '30 days'
        AND prompt_key='quality_audit.holistic_judge' AND NOT cache_hit
      GROUP BY model ORDER BY calls DESC, model`)).rows;
    const [appeals] = (await this.db.execute(sql`SELECT count(*)::int AS resolved,
        count(*) FILTER (WHERE status='approved')::int AS overturned
      FROM response_appeals WHERE status IN ('approved','dismissed')
        AND resolved_at >= now() - interval '30 days'`)).rows;
    return { queue, models, appeals };
  }

  async queueReviews(ids: string[], adminId: string) {
    if (!this.jobs?.enabled) throw new ServiceUnavailableException('審核排程尚未啟用');
    const selected = [...new Set(ids)];
    const queued = await this.db.execute(sql`
      INSERT INTO recovery_jobs (kind, ref, requested_by)
      SELECT 'audit', id::text, ${adminId}::uuid FROM survey_responses
      WHERE id IN (${sql.join(selected.map(id => sql`${id}::uuid`), sql`,`)})
        AND EXISTS (SELECT 1 FROM surveys s WHERE s.id = survey_responses.survey_id AND s.type = 'standard')
        AND (status='pending_review' OR (status='submitted' AND quality_score IS NULL))
        AND NOT COALESCE(quality_breakdown @> '{"manuallyApproved":true}'::jsonb, false)
      ON CONFLICT (kind, ref) DO UPDATE SET state='ready', requested_by=excluded.requested_by,
        attempts=0, reason=NULL, lease=NULL, due_at=now(), updated_at=now()
      WHERE recovery_jobs.state IN ('manual','done') RETURNING ref`);
    void this.drainAudits();
    return { queued: queued.rows.length, skipped: selected.length - queued.rows.length };
  }

  async retryQualityAudit(responseId: string, job?: Job) {
    const [response] = await this.db
      .select({
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
        behaviorLog: surveyResponses.behaviorLog,
      })
      .from(surveyResponses)
      .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
      .where(and(eq(surveyResponses.id, responseId), eq(surveys.type, 'standard')))
      .limit(1);
    if (!response) throw new NotFoundException('填答不存在');

    const behaviorLog = response.behaviorLog as BehaviorLogDto | null;
    const applied = await this.runQualityAuditAsync(responseId, {
      fillDurationSeconds: response.fillDurationSeconds,
      windowSwitchCount: behaviorLog?.windowSwitchCount,
      pasteEventCount: behaviorLog?.pasteEventCount,
      totalKeystrokes: behaviorLog?.totalKeystrokes,
      perQuestionTimes: behaviorLog
        ? Object.fromEntries(
            Object.entries(behaviorLog.perQuestionTimeMs ?? {}).map(([key, value]) => [key, value / 1000]),
          )
        : undefined,
    }, !job || !!job.requested_by, job);
    return { applied, message: applied ? '重新審核完成' : '此填答已由其他審核處理，已保留最新結果', responseId };
  }

  async approvePendingResponse(responseId: string): Promise<{ message: string; responseId: string }> {
    const [pending] = await this.db
      .select({
        guest: guestResponse,
        status: surveyResponses.status,
        surveyId: surveyResponses.surveyId,
        respondentId: surveyResponses.respondentId,
        surveyorId: surveys.surveyorId,
        title: surveys.title,
        targetCount: surveys.targetCount,
        rewardPoints: surveys.rewardPoints,
        rewardMode: surveys.rewardMode,
        lotteryDrawMode: surveys.lotteryDrawMode,
        lotteryCoinAmount: surveys.lotteryCoinAmount,
        lotteryPrize: surveys.lotteryPrize,
        lotteryDrawnAt: surveys.lotteryDrawnAt,
        isBrandSurvey: surveys.isBrandSurvey,
        couponBrand: surveys.couponBrand,
        couponTitle: surveys.couponTitle,
        couponCode: surveys.couponCode,
        couponExpiresAt: surveys.couponExpiresAt,
      })
      .from(surveyResponses)
      .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
      .where(and(eq(surveyResponses.id, responseId), eq(surveys.type, 'standard')))
      .limit(1);
    if (!pending) throw new NotFoundException('填答不存在');
    if (pending.status !== 'pending_review') {
      throw new ConflictException('只有待人工審核的填答可以核准');
    }
    if (pending.rewardMode === 'lottery' && pending.lotteryDrawnAt) {
      throw new ConflictException('抽獎已完成，無法再補入參與名單');
    }

    const acceptedCount = await this.db.transaction(async (tx) => {
      const claimed = await tx
        .update(surveyResponses)
        .set({
          status: 'submitted',
          // Record the decision atomically, without inventing a score for an unfinished audit.
          qualityBreakdown: sql`coalesce(${surveyResponses.qualityBreakdown}, '{}'::jsonb) || '{"manuallyApproved":true}'::jsonb`,
        })
        .where(and(eq(surveyResponses.id, responseId), eq(surveyResponses.status, 'pending_review')))
        .returning({ id: surveyResponses.id });
      if (claimed.length === 0) throw new ConflictException('此填答已被其他管理員處理');

      const [quota] = await tx
        .update(surveys)
        .set({ completedCount: sql`${surveys.completedCount} + 1` })
        .where(and(
          eq(surveys.id, pending.surveyId),
          pending.rewardMode === 'lottery'
            ? and(inArray(surveys.status, ['published', 'closed']), isNull(surveys.lotteryDrawnAt))
            : canReceive,
          sql`${surveys.completedCount} < ${surveys.targetCount}`,
        ))
        .returning({ completedCount: surveys.completedCount, targetCount: surveys.targetCount });
      if (!quota) throw new ConflictException('問卷已達配額或不再開放，無法核准此填答');

      if (quota.completedCount >= quota.targetCount) {
        await tx
          .update(surveys)
          .set({ status: 'closed' })
          .where(eq(surveys.id, pending.surveyId));
      }
      if (!pending.guest && pending.rewardMode === 'fixed' && pending.rewardPoints > 0) {
        await this.jobs?.enqueue(tx, 'reward', responseId, 60);
      }
      return quota.completedCount;
    });
    await this.handleAcceptedResponseAfterAudit(pending, responseId, acceptedCount);

    return { message: '填答已由人工核准並恢復有效資格', responseId };
  }

  // ─── 受試者信譽分更新 ─────────────────────────────────────────────────────

  private async updateRespondentStats(respondentId: string) {
    const [profile] = await this.db.update(respondentProfiles)
      .set({ totalCompleted: sql`${respondentProfiles.totalCompleted} + 1`, updatedAt: new Date() })
      .where(eq(respondentProfiles.userId, respondentId))
      .returning({ total: respondentProfiles.totalCompleted });
    if (!profile) return;
    const newTotal = profile.total;

    // 每完成 10 份 +1 分（透過 ReputationService 記入歷史）
    if (newTotal % 10 === 0) {
      await this.reputation.adjust(respondentId, 1, `完成 ${newTotal} 份問卷`);
    }
  }

  // ─── 防刷：每小時 / 每日填答上限 ───────────────────────────────────────────
  // 真人不可能短時間填大量問卷；超過上限直接擋下，避免刷點數。
  private static readonly MAX_SUBMISSIONS_PER_HOUR = 12;
  private static readonly MAX_SUBMISSIONS_PER_DAY = 40;

  private async reserveQuota(tx: DbExecutor, surveyId: string, count: number, subject?: string) {
    const [quota] = await tx
      .update(surveys)
      .set({
        completedCount: sql`${surveys.completedCount} + ${count}`,
        status: sql`CASE WHEN ${surveys.completedCount} + ${count} >= ${surveys.targetCount}
              THEN 'closed'::survey_status ELSE ${surveys.status} END`,
      })
      .where(
        and(
          eq(surveys.id, surveyId),
          canReceive,
          pilotVisible(subject),
          sql`${surveys.completedCount} + ${count} <= ${surveys.targetCount}
              AND (${surveys.autoCloseAfterN} IS NULL OR ${surveys.completedCount} + ${count} <= ${surveys.autoCloseAfterN})`,
        ),
      )
      .returning({ id: surveys.id });
    return quota;
  }

  private async readPreflight(surveyId: string, respondentId: string, subject: string) {
    const {
      rows: [profile],
    } = await timedRead(this.db
      .execute<Preflight>(sql`SELECT p.id,p.suspended_until AS until,p.suspended_reason AS reason,limits.*,
      ${pilotVisible(subject, sql`${surveyId}::uuid`)} AS allowed,
      EXISTS(SELECT FROM survey_responses WHERE respondent_id=${respondentId} AND survey_id=${surveyId}) AS receipt
      FROM (${this.submissionCounts(respondentId)}) limits
      LEFT JOIN respondent_profiles p ON p.user_id=${respondentId}`));
    return profile;
  }
  private readonly preflights = new SubmissionWindow<string, Preflight>(async (surveyId, users) => {
    if (users.length === 1) return [await this.readPreflight(surveyId, users[0], users[0])];
    const { rows } = await timedRead(this.db.execute<Preflight & { member: string }>(sql`
      SELECT u.member::text, p.id,p.suspended_until AS until,p.suspended_reason AS reason,limits.*,
        ${pilotVisible(sql`u.member`, sql`${surveyId}::uuid`)} AS allowed,
        EXISTS(SELECT FROM survey_responses WHERE respondent_id=u.member AND survey_id=${surveyId}) AS receipt
      FROM (SELECT jsonb_array_elements_text(${JSON.stringify(users)}::jsonb)::uuid AS member) u
      CROSS JOIN LATERAL (${this.submissionCounts(sql`u.member`)}) limits
      LEFT JOIN respondent_profiles p ON p.user_id=u.member`));
    const results = new Map(rows.map((p) => [p.member, p]));
    return users.map((user) => {
      const entry = results.get(user.toLowerCase());
      if (!entry) throw new ServiceUnavailableException();
      return entry;
    });
  }, 256);

  // Ordinary member submissions only. Accepted receipts, answers, drafts, jobs and
  // quota commit as one unit. Re-run exceptional cases individually after rollback.
  // undefined = use single path, null = another writer already committed this user.
  private readonly receipts = new SubmissionWindow<ReceiptInput, string | null | undefined>(
    async (surveyId, entries) => {
      const singles = () => entries.map(() => undefined);
      if (entries.length < 2 || entries.some((e) => e.user !== e.user.toLowerCase())) return singles();
      const users = entries.map((e) => e.user);
      const devices = entries.flatMap((e) => (e.row.fingerprintId ? [e.row.fingerprintId] : []));
      if (new Set(devices).size !== devices.length || new Set(users).size !== users.length) return singles();
      const members = JSON.stringify(entries.map((e) => ({ member: e.user, device: e.row.fingerprintId })));
      try {
        return await this.db.transaction(async (tx) => {
          // Match the single-request lock order. Read counts in a fresh statement
          // snapshot once all preceding commits are visible.
          // A materialized, ordered list keeps all accounts before all devices.
          // Return one row instead of streaming every void lock result.
          await tx.execute(sql`WITH keys AS MATERIALIZED (
            SELECT 1 AS priority, hashtext('response-rate') AS scope, member AS key
            FROM jsonb_array_elements_text(${JSON.stringify(users)}::jsonb) AS m(member)
            UNION ALL
            SELECT 2,hashtext(${surveyId}),device
            FROM jsonb_array_elements_text(${JSON.stringify(devices)}::jsonb) AS d(device)
          ), locked AS MATERIALIZED (
            SELECT pg_advisory_xact_lock(scope,hashtext(key)) FROM keys ORDER BY priority,key
          ) SELECT count(*) FROM locked`);
          const checks = await tx.execute<{ hour: number; day: number; shared: boolean }>(sql`
          SELECT limits.*,EXISTS(SELECT FROM survey_responses WHERE survey_id=${surveyId}
            AND fingerprint_id=u.device AND respondent_id<>u.member) AS shared
          FROM jsonb_to_recordset(${members}::jsonb) AS u(member uuid,device text)
          CROSS JOIN LATERAL (${this.submissionCounts(sql`u.member`)}) limits`);
          if (
            checks.rows.length !== users.length ||
            checks.rows.some(
              (c) =>
                c.shared ||
                c.hour >= ResponsesService.MAX_SUBMISSIONS_PER_HOUR ||
                c.day >= ResponsesService.MAX_SUBMISSIONS_PER_DAY,
            )
          )
            throw new RetryIndividually();
          // A bounded JSON recordset avoids thousands of driver parameters for
          // large forms. Bind only previously validated and scored fields.
          const { rows: saved } = await tx.execute<{ id: string; user: string }>(sql`
          INSERT INTO survey_responses(survey_id,respondent_id,status,submitted_at,started_at,fill_duration_seconds,
            anti_cheat_score,randomization_seed,fingerprint_id,behavior_log,suspicious_flags)
          SELECT ${surveyId},r."respondentId",'submitted',r."submittedAt",coalesce(r."startedAt",now()),
            r."fillDurationSeconds",r."antiCheatScore",r."randomizationSeed",r."fingerprintId",r."behaviorLog",r."suspiciousFlags"
          FROM jsonb_to_recordset(${JSON.stringify(entries.map((e) => e.row))}::jsonb) AS r(
            "respondentId" uuid,"submittedAt" timestamptz,"startedAt" timestamptz,"fillDurationSeconds" int,
            "antiCheatScore" int,"randomizationSeed" text,"fingerprintId" text,"behaviorLog" jsonb,"suspiciousFlags" jsonb)
          ON CONFLICT (survey_id,respondent_id) DO NOTHING RETURNING id,respondent_id AS "user"`);
          const ids = new Map(saved.map((row) => [row.user, row.id]));
          if (saved.length) {
            const fresh = entries.filter((e) => ids.has(e.user));
            if (fresh.length !== saved.length) throw new RetryIndividually();
            await this.drafts?.finishMembers(tx, surveyId, fresh);
            const answers = fresh.flatMap((e) =>
              e.answers.map((a) => ({ ...a, responseId: ids.get(e.user)! })),
            );
            await tx.execute(sql`INSERT INTO response_answers(response_id,survey_id,question_id,text_answer,selected_option_ids,rating_value)
            SELECT a."responseId",${surveyId},a."questionId",a."textAnswer",a."selectedOptionIds",a."ratingValue"
            FROM jsonb_to_recordset(${JSON.stringify(answers)}::jsonb) AS a(
              "responseId" uuid,"questionId" uuid,"textAnswer" text,"selectedOptionIds" jsonb,"ratingValue" int)`);
            await tx.execute(sql`INSERT INTO recovery_jobs(kind,ref)
            SELECT 'audit',jsonb_array_elements_text(${JSON.stringify(saved.map((r) => r.id))}::jsonb)`);
            // pilotVisible(undefined) intentionally excludes all invitation-only
            // forms. The per-user path checks individual passes on the retry.
            if (!(await this.reserveQuota(tx, surveyId, saved.length))) throw new RetryIndividually();
          }
          return entries.map((e) => ids.get(e.user) ?? null);
        });
      } catch (error) {
        // An unrepresentable value in one answer must not block unrelated
        // users. Only retry known rollback paths, never an ambiguous COMMIT.
        const code = (error as { cause?: { code?: string } })?.cause?.code;
        if (
          error instanceof RetryIndividually ||
          error instanceof PreconditionFailedException ||
          code?.startsWith('22') ||
          code === '23503' ||
          code === '40P01'
        )
          return singles();
        throw error;
      }
    },
    128,
  );

  private async checkSubmissionLimits(tx: DbExecutor, user: string, survey: string, device?: string) {
    // Acquire locks in a fixed order, then use a new statement snapshot so
    // that a concurrent commit made while we waited is visible to both checks.
    const account = sql`SELECT pg_advisory_xact_lock(hashtext('response-rate'), hashtext(${user}))`;
    await tx.execute(device ? sql`WITH account AS MATERIALIZED (${account})
      SELECT pg_advisory_xact_lock(hashtext(${survey}), hashtext(${device})) FROM account` : account);
    const shared = device ? sql`EXISTS(SELECT FROM survey_responses
      WHERE survey_id=${survey} AND fingerprint_id=${device} AND respondent_id<>${user})` : sql`false`;
    const { rows: [counts] } = await tx.execute<{ hour: number; day: number; shared: boolean }>(
      sql`SELECT limits.*, ${shared} AS shared FROM (${this.submissionCounts(user)}) limits`);
    this.assertRate(counts);
    return counts.shared;
  }

  private submissionCounts(user: string | ReturnType<typeof sql>) {
    return sql`SELECT count(*) FILTER (WHERE submitted_at >= now()-interval '1 hour')::int AS hour,
        count(*)::int AS day FROM survey_responses
      WHERE respondent_id=${user} AND submitted_at>=now()-interval '1 day'
        AND status IN ('submitted','pending_review','rewarded','rejected')`;
  }

  private assertRate(counts: { hour: number; day: number }) {
    if (counts.hour >= ResponsesService.MAX_SUBMISSIONS_PER_HOUR) {
      throw new BadRequestException(
        `本小時填答已達上限（${ResponsesService.MAX_SUBMISSIONS_PER_HOUR} 份），請稍後再試。這是維持問卷品質的防濫用機制。`,
      );
    }
    if (counts.day >= ResponsesService.MAX_SUBMISSIONS_PER_DAY) {
      throw new BadRequestException(
        `近 24 小時填答已達上限（${ResponsesService.MAX_SUBMISSIONS_PER_DAY} 份），請稍後再試。`,
      );
    }
  }

  /** 暫時封禁受試者（防機器人 / 防濫用）。寫 respondentProfiles.suspendedUntil + 通知。 */
  private async suspendRespondent(respondentId: string, durationMs: number, reason: string) {
    const suspendedUntil = new Date(Date.now() + durationMs);
    const profileRows = await this.db
      .select({ id: respondentProfiles.id })
      .from(respondentProfiles)
      .where(eq(respondentProfiles.userId, respondentId))
      .limit(1);
    if (profileRows[0]) {
      await this.db
        .update(respondentProfiles)
        .set({ suspendedUntil, suspendedReason: reason, updatedAt: new Date() })
        .where(eq(respondentProfiles.id, profileRows[0].id));
    }
    await this.notifications
      .create({
        userId: respondentId,
        type: 'system',
        title: '帳號已暫停填答',
        body: `${reason}。期間無法填答，過後自動恢復。`,
        metadata: { suspendedUntil: suspendedUntil.toISOString() },
      })
      .catch(() => undefined);
    this.logger.warn(`受試者 ${respondentId} 暫時封禁：${reason}`);
  }

  /**
   * 機器人 / 爬蟲偵測：若短時間內多筆「填答時間極短」的提交（anti-cheat 高分），
   * 視為自動化刷填 → 暫時封禁。回傳 true 表示已封禁（呼叫端應拒絕本次提交）。
   */
  private async detectBotBurstAndBan(respondentId: string, currentAntiCheatScore: number): Promise<boolean> {
    // 本次非極快 → 不觸發
    if (currentAntiCheatScore < 50) return false;
    const [row] = await this.db
      .select({ c: sql<number>`count(*)::int` })
      .from(surveyResponses)
      .where(
        and(
          eq(surveyResponses.respondentId, respondentId),
          sql`${surveyResponses.antiCheatScore} >= 50`,
          sql`${surveyResponses.submittedAt} >= NOW() - interval '30 minutes'`,
        ),
      );
    // 含本次：最近 30 分鐘已有 >=2 筆極快 → 連同本次第 3 筆，判定為機器人
    if ((row?.c ?? 0) >= 2) {
      await this.suspendRespondent(
        respondentId,
        24 * 60 * 60 * 1000,
        '系統偵測到疑似自動化／機器人快速填答，暫停填答 24 小時',
      );
      return true;
    }
    return false;
  }

  // ─── Phase 5.5：停權檢查（過期會自動清除）─────────────────────────────────
  private async assertCanSubmit(surveyId: string, respondentId: string, subject: string) {
    // One preflight round trip. Repeat the aggregate under the account lock at commit.
    const profile =
      this.jobs?.enabled && subject === respondentId
        ? await this.preflights.schedule(surveyId, respondentId)
        : await this.readPreflight(surveyId, respondentId, subject);
    if (profile.allowed === false) throw new NotFoundException('問卷不存在或尚未上架');
    if (profile.receipt) throw new ConflictException('您已填寫過此問卷');
    if (!profile.id || !profile.until) return this.assertRate(profile);
    const now = new Date();
    const until = new Date(profile.until);
    if (until > now) {
      const days = Math.ceil((until.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
      throw new ForbiddenException(`${profile.reason ?? '帳號暫停接案'}（剩 ${days} 天）`);
    }
    // 已過期 → 自動解除
    await this.db
      .update(respondentProfiles)
      .set({ suspendedUntil: null, suspendedReason: null, updatedAt: now })
      .where(and(eq(respondentProfiles.id, profile.id), sql`${respondentProfiles.suspendedUntil} <= now()`));
    this.assertRate(profile);
  }

  async getMyResponses(respondentId: string) {
    const rows = await this.db
      .select({
        responseId: surveyResponses.id,
        surveyId: surveyResponses.surveyId,
        status: surveyResponses.status,
        payment: transactions.status,
        // Expose only the supported skin and the value of the respondent's matching credit.
        scratchCard: sql<string | null>`case when ${surveys.type}='standard'
          and ${surveys.rewardMode}='fixed' and ${surveys.rewardPoints}>0
          and ${surveys.externalUrl} is null and ${surveys.theme}->>'scratchCard' in ('jade','rose')
          then ${surveys.theme}->>'scratchCard' end`,
        cardPrize: sql<{tier:number;amount:number}|null>`(select json_build_object('tier',win.metadata->'tier','amount',win.amount) from transactions win where win.external_provider='card_win' and win.external_ref=${surveyResponses.id}::text and win.user_id=${surveyResponses.respondentId} and win.related_survey_id=${surveys.id} and win.status='success')`,
        cards: sql<number[]|null>`${surveys.theme}->'cards'`,
        couponTitle: sql<string | null>`(select c.title from user_coupons c where c.response_id=${surveyResponses.id} and c.user_id=${surveyResponses.respondentId} and c.survey_id=${surveys.id} limit 1)`,
        creditedPoints: sql<number | null>`case when ${transactions.status}='success'
          and ${transactions.amount}>0 then ${transactions.amount} end`,
        evidence: this.jobs?.enabled ? legacyEvidence : sql<null>`null`,
        approved: sql<boolean>`${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb`,
        submittedAt: surveyResponses.submittedAt,
        surveyTitle: surveys.title,
        isBrandSurvey: surveys.isBrandSurvey,
        rewardPoints: surveys.rewardPoints,
        rewardMode: surveys.rewardMode,
        lotteryCoinAmount: surveys.lotteryCoinAmount,
        lotteryPrize: surveys.lotteryPrize,
        lotteryWinnerCount: surveys.lotteryWinnerCount,
        lotteryDrawMode: surveys.lotteryDrawMode,
        lotteryDrawAt: surveys.lotteryDrawAt,
        lotteryDrawnAt: surveys.lotteryDrawnAt,
        qualityScore: surveyResponses.qualityScore,
        // Keep internal review metadata out of the respondent's score report.
        qualityBreakdown: sql`case when ${surveyResponses.qualityBreakdown} ? 'manuallyApproved'
          then nullif(${surveyResponses.qualityBreakdown} - 'manuallyApproved', '{}'::jsonb)
          else ${surveyResponses.qualityBreakdown} end`,
        suspiciousFlags: surveyResponses.suspiciousFlags,
      })
      .from(surveyResponses)
      .innerJoin(surveys, eq(surveyResponses.surveyId, surveys.id))
      .leftJoin(transactions, and(eq(transactions.relatedResponseId, surveyResponses.id),
        eq(transactions.type, 'reward_in'), eq(transactions.userId, respondentId)))
      .where(eq(surveyResponses.respondentId, respondentId))
      .orderBy(desc(surveyResponses.submittedAt));

    return rows.map(({ payment, approved, evidence, ...r }) => ({
      ...r,
      ticket: r.lotteryCoinAmount && ['submitted','rewarded'].includes(r.status)
        ? lotteryTicket(r.surveyId,r.responseId) : null,
      rewardStatus: r.rewardMode !== 'fixed' || r.rewardPoints <= 0 || !['submitted', 'rewarded'].includes(r.status)
        ? null : evidence && evidence !== 'linked' ? 'held' : payment === 'success' ? 'paid' : payment || approved || r.qualityScore !== null || r.status === 'rewarded'
          ? 'pending' : 'review',
      surveyTitle: redactPii(r.surveyTitle),
      qualityBreakdown: redactPayload(r.qualityBreakdown), suspiciousFlags: redactPayload(r.suspiciousFlags),
    }));
  }

  // ─── 問券方：取得問卷填答統計 ────────────────────────────────────────────────

  async attachments(surveyId:string, owner:string, questionId:string, page:number) {
    const [field] = await this.db.select({config:surveyQuestions.config})
      .from(surveyQuestions).innerJoin(surveys,eq(surveyQuestions.surveyId,surveys.id))
      .where(and(eq(surveys.id,surveyId),eq(surveys.surveyorId,owner),eq(surveys.type,'standard'),eq(surveyQuestions.id,questionId)));
    if ((field?.config as {variant?:string})?.variant !== 'attachment') throw new NotFoundException('查無上傳題');
    const rows = await this.db.select({text:responseAnswers.textAnswer})
      .from(responseAnswers).innerJoin(surveyResponses,eq(responseAnswers.responseId,surveyResponses.id))
      .where(and(eq(responseAnswers.questionId,questionId),eq(responseAnswers.surveyId,surveyId),
        eq(surveyResponses.surveyId,surveyId),inArray(surveyResponses.status,['submitted','rewarded']),
        sql`length(${responseAnswers.textAnswer}) > 0`))
      .orderBy(surveyResponses.id).limit(9).offset((page-1)*8);
    return {more:rows.length>8, images:rows.slice(0,8).map(row=>this.crypto.tryDecrypt(row.text))
      .filter((value):value is string=>!!value && value.startsWith('data:image/webp;base64,'))};
  }

  async getSurveyStats(surveyId: string, surveyorId: string) {
    // 確認是問券方本人
    const surveyRows = await this.db
      .select({
        surveyorId: surveys.surveyorId,
        title: surveys.title,
        completedCount: surveys.completedCount,
        targetCount: surveys.targetCount,
        rewardMode: surveys.rewardMode,
        lotteryCoinAmount: surveys.lotteryCoinAmount,
        lotteryPrize: surveys.lotteryPrize,
        lotteryWinnerCount: surveys.lotteryWinnerCount,
        lotteryDrawMode: surveys.lotteryDrawMode,
        lotteryDrawAt: surveys.lotteryDrawAt,
        lotteryDrawnAt: surveys.lotteryDrawnAt,
      })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);

    const survey = surveyRows[0];
    if (!survey) throw new NotFoundException('問卷不存在');
    if (survey.surveyorId !== surveyorId) throw new ForbiddenException('無權存取此問卷統計');

    // Use the same eligibility snapshot for counts, question statistics and routing coverage.
    const qualityRows = await this.db
      .select({
        id: surveyResponses.id,
        qualityScore: surveyResponses.qualityScore,
        status: surveyResponses.status,
      })
      .from(surveyResponses)
      .where(
        and(
          eq(surveyResponses.surveyId, surveyId),
          inArray(surveyResponses.status, ['submitted', 'rewarded', 'pending_review', 'rejected']),
        ),
      );
    const qualityDistribution = qualityDistributionFor(qualityRows);
    const { ids, pendingReview, excluded } = responseScope(qualityRows);
    const answers = await loadExportAnswers(this.db, surveyId, ids);

    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const options =
      qIds.length > 0
        ? await this.db
            .select()
            .from(questionOptions)
            .where(
              qIds.length === 1
                ? eq(questionOptions.questionId, qIds[0])
                : inArray(questionOptions.questionId, qIds),
            )
            .orderBy(questionOptions.sortOrder)
        : [];

    const grouped = groupByQuestion(answers);
    const optionsByQuestion = groupByQuestion(options);
    const questionStats = questions.map(q => ({
      questionId: q.id, type: q.type, title: redactPii(q.title),
      typeLabel: reportQuestionLabel(q.type, (q.config ?? {}) as Record<string, unknown>),
      sentimentEligible: isProse(q),
      excludeFromInsights: !!privateField(q) || (q.config as { isAttentionCheck?: boolean } | null)?.isAttentionCheck === true,
      ...questionSummary(q, grouped.get(q.id) ?? [], optionsByQuestion.get(q.id) ?? []),
    }));

    const rules = await this.db.select().from(surveyLogicRules).where(eq(surveyLogicRules.surveyId, surveyId));
    const coverage = questionCoverage(questions, options, rules, ids, answers);

    return {
      surveyId,
      title: redactPii(survey.title),
      totalResponses: ids.length,
      pendingReview,
      excluded,
      targetCount: survey.targetCount,
      rewardMode: survey.rewardMode,
      lotteryCoinAmount: survey.lotteryCoinAmount,
      lotteryPrize: survey.lotteryPrize,
      lotteryWinnerCount: survey.lotteryWinnerCount,
      lotteryDrawMode: survey.lotteryDrawMode,
      lotteryDrawAt: survey.lotteryDrawAt,
      lotteryDrawnAt: survey.lotteryDrawnAt,
      questionStats: questionStats.map(q => ({ ...q, ...coverage(q.questionId, q.totalAnswers) })),
      qualityDistribution,
    };
  }

  // ─── 問券方：取得指定題目的逐筆文字回答（供 per-response sentiment 使用）────────

  /**
   * 取得指定問卷 + 題目的所有已提交文字回答，含 responseId。
   * 只回傳有非空白 textAnswer 的列。
   */
  async getTextAnswersForQuestion(
    surveyId: string,
    questionId: string,
    surveyorId: string,
  ): Promise<Array<{ responseId: string; text: string }>> {
    // 確認是問券方本人
    const surveyRows = await this.db
      .select({ surveyorId: surveys.surveyorId })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);

    if (!surveyRows[0]) throw new NotFoundException('問卷不存在');
    if (surveyRows[0].surveyorId !== surveyorId) throw new ForbiddenException('無權存取此問卷');

    const rows = await this.db
      .select({
        responseId: responseAnswers.responseId,
        title: surveyQuestions.title, type: surveyQuestions.type, config: surveyQuestions.config,
        textAnswer: responseAnswers.textAnswer,
      })
      .from(responseAnswers)
      .innerJoin(surveyQuestions, eq(responseAnswers.questionId, surveyQuestions.id))
      .innerJoin(surveyResponses, eq(responseAnswers.responseId, surveyResponses.id))
      .where(
        and(
          eq(responseAnswers.surveyId, surveyId),
          eq(surveyQuestions.surveyId, surveyId),
          eq(surveyResponses.surveyId, surveyId),
          eq(responseAnswers.questionId, questionId),
          inArray(surveyResponses.status, ['submitted', 'rewarded']),
        ),
      );

    return rows
      // 矩陣、日期等也以文字儲存，逐筆與整題情緒分析只採用開放回答。
      .filter((r) => isProse(r) && r.textAnswer?.trim() && !looksEncryptedCipher(r.textAnswer))
      .map((r) => ({ responseId: r.responseId, text: redactExportAnswer(r.textAnswer, r) }));
  }

  /**
   * 管理員專用：解密某問卷所有「個資加密題」的答案。
   * 僅供 AdminGuard（role==='admin'，即超級管理員）呼叫，問卷方無此權限。
   */
  async getEncryptedAnswersForAdmin(surveyId: string) {
    const rows = await this.db
      .select({
        responseId: responseAnswers.responseId,
        questionId: responseAnswers.questionId,
        questionTitle: surveyQuestions.title,
        config: surveyQuestions.config,
        textAnswer: responseAnswers.textAnswer,
        submittedAt: surveyResponses.submittedAt,
      })
      .from(responseAnswers)
      .innerJoin(surveyResponses, eq(responseAnswers.responseId, surveyResponses.id))
      .innerJoin(surveyQuestions, eq(responseAnswers.questionId, surveyQuestions.id))
      .where(
        and(
          eq(responseAnswers.surveyId, surveyId),
          eq(surveyQuestions.surveyId, surveyId),
          eq(surveyResponses.surveyId, surveyId),
          inArray(surveyResponses.status, ['submitted', 'rewarded']),
        ),
      );

    return rows
      .filter((r) => (r.config as { encrypted?: boolean } | null)?.encrypted === true && looksEncryptedCipher(r.textAnswer))
      .map((r) => ({
        responseId: r.responseId,
        questionId: r.questionId,
        questionTitle: redactPii(r.questionTitle),
        value: this.crypto.tryDecrypt(r.textAnswer),
        submittedAt: r.submittedAt,
      }));
  }

  // ─── 問券方：每日填答趨勢（近 30 天）────────────────────────────────────────

  async getSurveyTrend(surveyId: string, surveyorId: string): Promise<{ date: string; count: number }[]> {
    const surveyRows = await this.db
      .select({ surveyorId: surveys.surveyorId })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);

    if (!surveyRows[0]) throw new NotFoundException('問卷不存在');
    if (surveyRows[0].surveyorId !== surveyorId) throw new ForbiddenException('無權存取');

    // 近 30 天每天的提交數
    const rows = await this.db
      .select({
        date: sql<string>`DATE(submitted_at AT TIME ZONE 'Asia/Taipei')`,
        count: sql<number>`COUNT(*)::int`,
      })
      .from(surveyResponses)
      .where(
        and(
          eq(surveyResponses.surveyId, surveyId),
          inArray(surveyResponses.status, ['submitted', 'rewarded']),
          sql`submitted_at >= NOW() - INTERVAL '30 days'`,
        ),
      )
      .groupBy(sql`DATE(submitted_at AT TIME ZONE 'Asia/Taipei')`)
      .orderBy(sql`DATE(submitted_at AT TIME ZONE 'Asia/Taipei')`);

    // 補齊近 30 天的空日期（鍵必須與 SQL 的 Asia/Taipei DATE 對齊，不可用 UTC toISOString）
    const countByDate = new Map(rows.map((r) => [String(r.date).slice(0, 10), r.count]));
    const result: { date: string; count: number }[] = [];
    const taipeiKey = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d);
    const todayKey = taipeiKey(new Date());
    // 以台北今日正午為錨，往回推 29 天，避免 DST/邊界偏移
    const anchor = new Date(`${todayKey}T12:00:00+08:00`);
    for (let i = 29; i >= 0; i--) {
      const d = new Date(anchor.getTime() - i * 86_400_000);
      const key = taipeiKey(d);
      result.push({ date: key, count: countByDate.get(key) ?? 0 });
    }
    return result;
  }

  // ─── 問券方：受訪者清單（匿名化 token + 提交時間）───────────────────────────

  async getRespondents(
    surveyId: string,
    surveyorId: string,
    page = 1,
    pageSize = 20,
  ): Promise<{
    total: number;
    page: number;
    pageSize: number;
    respondents: Array<{
      anonymousToken: string;
      status: string;
      submittedAt: string | null;
      fillDurationSeconds: number | null;
      qualityScore: number | null;
    }>;
  }> {
    const surveyRows = await this.db
      .select({ surveyorId: surveys.surveyorId })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);

    if (!surveyRows[0]) throw new NotFoundException('問卷不存在');
    if (surveyRows[0].surveyorId !== surveyorId) throw new ForbiddenException('無權存取');

    const offset = (page - 1) * pageSize;

    // Match the quality distribution, including submissions awaiting manual review.
    const submitted = and(
      eq(surveyResponses.surveyId, surveyId),
      inArray(surveyResponses.status, ['submitted', 'rewarded', 'pending_review', 'rejected']),
    );
    const [countRows, rows] = await Promise.all([
      this.db
        .select({ cnt: sql<number>`COUNT(*)::int` })
        .from(surveyResponses)
        .where(submitted),
      this.db
        .select({
          respondentId: surveyResponses.respondentId,
          status: surveyResponses.status,
          submittedAt: surveyResponses.submittedAt,
          fillDurationSeconds: surveyResponses.fillDurationSeconds,
          qualityScore: surveyResponses.qualityScore,
        })
        .from(surveyResponses)
        .where(submitted)
        .orderBy(desc(surveyResponses.submittedAt))
        .limit(pageSize)
        .offset(offset),
    ]);

    const total = countRows[0]?.cnt ?? 0;

    // 同問卷內穩定，避免跨問卷連結受訪者。
    const respondents = rows.map((r) => {
      const hash = pseudonym(surveyId, r.respondentId).slice(2);
      return {
        anonymousToken: hash.slice(0, 8).toUpperCase(),
        status: r.status,
        submittedAt: r.submittedAt?.toISOString() ?? null,
        fillDurationSeconds: r.fillDurationSeconds,
        qualityScore: r.qualityScore,
      };
    });

    return { total, page, pageSize, respondents };
  }

  // ─── 問券方：匯出填答 JSON（結構化，給程式/資料分析用）───────────────────

  async exportSurveyResponsesJson(
    surveyId: string,
    surveyorId: string,
    exportOpts: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<{
    survey: { id: string; title: string };
    exportedAt: string;
    totalResponses: number;
    questions: Array<{ id: string; title: string; type: string; typeLabel: string; order: number }>;
    responses: Array<Record<string, unknown>>;
  }> {
    const surveyRows = await this.db
      .select({ surveyorId: surveys.surveyorId, title: surveys.title })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);
    if (!surveyRows[0]) throw new NotFoundException('問卷不存在');
    if (surveyRows[0].surveyorId !== surveyorId) throw new ForbiddenException('無權存取');

    const questions = await this.db
      .select({ id: surveyQuestions.id, title: surveyQuestions.title, type: surveyQuestions.type, config: surveyQuestions.config, sortOrder: surveyQuestions.sortOrder })
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const minScore = exportOpts.minQualityScore ?? 70;
    let responses = await this.db
      .select({
        responseId: surveyResponses.id,
        submittedAt: surveyResponses.submittedAt,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
        qualityScore: surveyResponses.qualityScore,
      })
      .from(surveyResponses)
      .where(and(eq(surveyResponses.surveyId, surveyId), inArray(surveyResponses.status, ['submitted', 'rewarded'])))
      .orderBy(surveyResponses.submittedAt);
    if (exportOpts.cleanOnly) {
      responses = responses.filter((r) => meetsQualityMinimum(r.qualityScore, minScore));
    }

    const responseIds = responses.map((r) => r.responseId);
    const lookup = indexAnswers(await loadExportAnswers(this.db, surveyId, responseIds));
    const qIds = questions.map((q) => q.id);
    const options = qIds.length
      ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds))
      : [];

    const labelsById = exportOptionLabels(options);
    const titles = questions.map(q => redactPii(q.title));
    return {
      survey: { id: surveyId, title: redactPii(surveyRows[0].title) },
      exportedAt: new Date().toISOString(),
      totalResponses: responses.length,
      // Imported sort keys can have gaps. Use the same displayed order as CSV, XLSX and PDF.
      questions: questions.map((q, index) => ({
        id: q.id, title: titles[index], type: q.type, order: index + 1,
        typeLabel: reportQuestionLabel(q.type, (q.config ?? {}) as Record<string, unknown>),
      })),
      responses: responses.map((r) => {
        return {
          responseId: r.responseId,
          submittedAt: r.submittedAt,
          fillDurationSeconds: r.fillDurationSeconds,
          qualityScore: r.qualityScore,
          answers: questions.map((q, index) => ({
            questionId: q.id,
            order: index + 1,
            title: titles[index],
            ...creatorAnswer(lookup(r.responseId, q.id), labelsById, q),
          })),
        };
      }),
    };
  }

  // ─── 問券方：匯出填答 CSV ─────────────────────────────────────────────────

  async exportSurveyResponsesCsv(
    surveyId: string,
    surveyorId: string,
    exportOpts: { cleanOnly?: boolean; minQualityScore?: number } = {},
  ): Promise<string> {
    const surveyRows = await this.db
      .select({ surveyorId: surveys.surveyorId, title: surveys.title })
      .from(surveys)
      .where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard')))
      .limit(1);

    if (!surveyRows[0]) throw new NotFoundException('問卷不存在');
    if (surveyRows[0].surveyorId !== surveyorId) throw new ForbiddenException('無權存取');

    const questions = await this.db
      .select({ id: surveyQuestions.id, title: surveyQuestions.title, type: surveyQuestions.type, config: surveyQuestions.config, sortOrder: surveyQuestions.sortOrder })
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    // cleanOnly 模式：只匯出 quality_score >= threshold（預設 70）
    const minScore = exportOpts.minQualityScore ?? 70;
    let responses = await this.db
      .select({
        responseId: surveyResponses.id,
        submittedAt: surveyResponses.submittedAt,
        fillDurationSeconds: surveyResponses.fillDurationSeconds,
        antiCheatScore: surveyResponses.antiCheatScore,
        qualityScore: surveyResponses.qualityScore,
      })
      .from(surveyResponses)
      .where(and(eq(surveyResponses.surveyId, surveyId), inArray(surveyResponses.status, ['submitted', 'rewarded'])))
      .orderBy(surveyResponses.submittedAt);
    if (exportOpts.cleanOnly) {
      responses = responses.filter((r) => meetsQualityMinimum(r.qualityScore, minScore));
    }

    // CSV header
    const header = toCsvLine([
      'response_id', 'submitted_at', 'fill_duration_sec', 'anti_cheat_score', 'quality_score',
      ...questions.map((q, index) => `Q${index + 1}_${redactPii(q.title).replace(/,/g, '；').slice(0, 30)}`),
    ]);

    if (responses.length === 0) return header;

    const responseIds = responses.map((r) => r.responseId);
    const lookup = indexAnswers(await loadExportAnswers(this.db, surveyId, responseIds));

    const qIds = questions.map((q) => q.id);
    const options =
      qIds.length > 0
        ? await this.db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds))
        : [];

    const labelsById = exportOptionLabels(options);
    const rows = responses.map((r) => {
      const qCells = questions.map((q) => {
        const a = lookup(r.responseId, q.id);
        const { value, otherText } = creatorAnswer(a, labelsById, q);
        if (!Array.isArray(value)) return value ?? '';
        const selected = value.join('|');
        return otherText ? `${selected}（補充：${otherText}）` : selected;
      });

      return toCsvLine([
        r.responseId,
        r.submittedAt ? new Date(r.submittedAt).toISOString() : '',
        r.fillDurationSeconds ?? '',
        r.antiCheatScore ?? '',
        r.qualityScore ?? '',
        ...qCells,
      ]);
    });

    return [header, ...rows].join('\n');
  }

  async analyzeSentimentCrossTab(surveyId: string, surveyorId: string, field: 'gender' | 'ageRange') {
    const surveyRows = await this.db
      .select({ surveyorId: surveys.surveyorId })
      .from(surveys).where(and(eq(surveys.id, surveyId), eq(surveys.type, 'standard'))).limit(1);
    if (!surveyRows[0]) throw new NotFoundException('問卷不存在');
    if (surveyRows[0].surveyorId !== surveyorId) throw new ForbiddenException('無權存取');
    const rows = await this.db
      .select({
        sentiment: surveyResponses.sentiment,
        gender: respondentProfiles.gender,
        ageRange: respondentProfiles.ageRange,
      })
      .from(surveyResponses)
      .innerJoin(respondentProfiles, eq(respondentProfiles.userId, surveyResponses.respondentId))
      .where(
        and(
          eq(surveyResponses.surveyId, surveyId),
          inArray(surveyResponses.status, ['submitted', 'rewarded']),
          inArray(surveyResponses.sentiment, ['positive', 'neutral', 'negative']),
        ),
      );

    const grouped = new Map<string, { positive: number; neutral: number; negative: number; total: number }>();
    for (const r of rows) {
      const group = field === 'gender' ? (r.gender ?? 'unknown') : (r.ageRange ?? 'unknown');
      const cur = grouped.get(group) ?? { positive: 0, neutral: 0, negative: 0, total: 0 };
      const sentiment = r.sentiment as 'positive' | 'neutral' | 'negative';
      cur[sentiment] += 1;
      cur.total += 1;
      grouped.set(group, cur);
    }

    const groups = [...grouped.entries()].map(([label, counts]) => ({
      groupLabel: label,
      positive: counts.positive,
      neutral: counts.neutral,
      negative: counts.negative,
      total: counts.total,
    }));

    return { surveyId, field, groups, generatedAt: new Date().toISOString() };
  }
}
