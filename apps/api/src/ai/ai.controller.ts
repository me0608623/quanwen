import {
  Body, Inject, Optional, Header, ConflictException, ForbiddenException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { DEFAULT_SURVEY_MODEL, reportSlot, SurveyModelSchema, type SurveyModel } from './survey-models';
import { z } from 'zod';
import { DB,type AppDb } from '../db';
import {sharedReport} from './report-lease';
import { ReportQueue, type Receipt } from './report-queue';
import { taskModels } from './task-policy';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { AiQuota } from '../common/ai-quota.decorator';
import { AiQuotaGuard } from '../common/guards/ai-quota.guard';
import { AiUsageService } from '../common/ai-usage.service';
import { AiPromptDedupeService } from '../common/ai-prompt-dedupe.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SurveysService } from '../surveys/surveys.service';
import { ResponsesService } from '../responses/responses.service';
import { AiInsightsService, prepareInsightStats } from '../surveys/ai-insights.service';
import { insightsCacheKey } from '../surveys/analysis/insights-cache';
import { AiReportStoreService } from '../surveys/ai-report-store.service';
import { AnalyticsService } from '../analytics/analytics.service';
import {
  AiInterpretStatisticsSchema,
  type AiInterpretStatisticsDto,
} from './dto/interpret-statistics.dto.js';
import {
  AiOptimizeSurveySchema,
  type AiOptimizeSurveyDto,
} from './dto/optimize-survey.dto';
import {
  AiAnalyzeResponsesSchema,
  type AiAnalyzeResponsesDto,
} from './dto/analyze-responses.dto';
import { AiDraftSchema, type AiDraftDto } from '../surveys/dto/ai-draft.dto';
import {
  InterpretStatisticsBatchSchema,
  type InterpretStatisticsBatchDto,
} from './dto/interpret-statistics-batch.dto.js';

@Controller('ai')
@UseGuards(JwtAuthGuard, AiQuotaGuard)
export class AiController {
  private readonly logger = new Logger(AiController.name);
  private readonly pendingReports = new Map<string, Promise<unknown>>();

  constructor(
    private readonly surveysService: SurveysService,
    private readonly responsesService: ResponsesService,
    private readonly aiInsightsService: AiInsightsService,
    private readonly aiUsageService: AiUsageService,
    private readonly aiReportStore: AiReportStoreService,
    private readonly analyticsService: AnalyticsService,
    private readonly dedupe: AiPromptDedupeService,
    @Optional() @Inject(DB) private readonly database?: AppDb,
    @Optional() private readonly queue?: ReportQueue,
  ) {
    queue?.register('survey',async(job,commit)=>{
      const input = AiAnalyzeResponsesSchema.extend({revision:z.string()}).parse(job.input);
      const {revision,...dto}=input;
      if(dto.surveyId!==job.subject)throw new ForbiddenException();
      if(!(await this.aiUsageService.checkQuota(job.owner,'analyze_responses')).allowed ||
         !(await this.aiUsageService.checkTokenBudget(job.owner,AiUsageService.estimateTokens(JSON.stringify(dto)))).allowed)
        throw new ForbiddenException();
      return this.runAnalysis(job.owner,dto,false,commit,revision);
    });
  }

  @Get('report-jobs')
  @Header('Cache-Control','private, no-store')
  reportJob(@Req() req:Request & {user:AuthenticatedUser},
    @Query(new ZodValidationPipe(z.union([z.object({id:z.string().uuid()}).strict(),
      z.object({kind:z.enum(['survey','external']),subject:z.string().uuid()}).strict()])))
    q:{id:string}|{kind:'survey'|'external';subject:string}){
    return this.queue!.status(req.user.id,q);
  }

  private recommendations?: { until: number; data: ReturnType<typeof taskModels> };
  @Get('task-models')
  async recommendedModels() {
    if (!this.database || !(process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true'))
      return {};
    if (!this.recommendations || this.recommendations.until <= Date.now()) {
      this.recommendations = { until: Date.now() + 60000, data: taskModels(this.database) };
    }
    return this.recommendations.data;
  }

  @Post('optimize-survey')
  @HttpCode(HttpStatus.OK)
  @AiQuota('optimize_survey')
  async optimizeSurvey(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body(new ZodValidationPipe(AiOptimizeSurveySchema)) dto: AiOptimizeSurveyDto,
  ) {
    const userId = req.user.id;
    const dedupeKey = this.dedupe.makeKey(userId, dto);
    const cached = this.dedupe.get<unknown>(dedupeKey);
    if (cached !== undefined) return cached;

    const result = await this.surveysService.aiImprove(dto.surveyId, userId);
    await Promise.all([
      this.aiUsageService.incrementUsage(userId, 'optimize_survey'),
      this.aiUsageService.incrementTokenUsage(userId, AiUsageService.estimateTokens(JSON.stringify(dto))),
    ]);
    this.dedupe.set(dedupeKey, result);
    return result;
  }

  @Post('generate-questions')
  @HttpCode(HttpStatus.OK)
  @AiQuota('generate_questions')
  async generateQuestions(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body(new ZodValidationPipe(AiDraftSchema)) dto: AiDraftDto,
  ) {
    const userId = req.user.id;
    const draft = { ...dto, model: dto.model ?? DEFAULT_SURVEY_MODEL };
    const dedupeKey = this.dedupe.makeKey(userId, draft);
    const cached = this.dedupe.get<unknown>(dedupeKey);
    if (cached !== undefined) return cached;

    const result = await this.surveysService.generateAiDraft(draft);
    await Promise.all([
      this.aiUsageService.incrementUsage(userId, 'generate_questions'),
      this.aiUsageService.incrementTokenUsage(userId, AiUsageService.estimateTokens(JSON.stringify(dto))),
    ]);
    this.dedupe.set(dedupeKey, result);
    return result;
  }

  @Post('analyze-responses')
  @HttpCode(HttpStatus.OK)
  @AiQuota('analyze_responses')
  async analyzeResponses(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body(new ZodValidationPipe(AiAnalyzeResponsesSchema)) dto: AiAnalyzeResponsesDto,
    @Query('background') background?: string,
  ) {
    return this.runAnalysis(req.user.id,dto,background==='1');
  }

  private async runAnalysis(userId:string,dto:AiAnalyzeResponsesDto,background:boolean,commit?:Receipt,revision?:string){
    const model = dto.model ?? DEFAULT_SURVEY_MODEL;
    // Recheck ownership and the current results even within the 60-second retry window.
    const stats = await this.responsesService.getSurveyStats(dto.surveyId, userId);
    const { title, totalResponses, questionStats, qualityDistribution } = prepareInsightStats(stats);
    const statsKey = insightsCacheKey(
      { title, totalResponses, questionStats, qualityDistribution },
      dto.reportType,
    );
    if(background && this.queue)return this.queue.submit(userId,'survey',dto.surveyId,{...dto,model,revision:statsKey});
    if(revision!==undefined && revision!==statsKey)throw new ConflictException('樣本已變動，請重新產生。');
    const dedupeKey = this.dedupe.makeKey(userId, { ...dto, model });
    // A different worker may have replaced the saved report since our last request.
    const reportDb = process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true'
      ? this.database : undefined;
    if (!reportDb) {
      const cached = this.dedupe.get<{ statsKey: string; response: unknown }>(dedupeKey);
      if (cached?.statsKey === statsKey) return cached.response;
    }

    // Share the entire operation, including quota updates and saving, until it settles.
    const pendingKey = `${dedupeKey}:${statsKey}`;
    const pending = this.pendingReports.get(pendingKey);
    if (pending) return pending;

    const work = reportDb
      ? sharedReport(reportDb, pendingKey, userId, dto.surveyId, model, AiUsageService.estimateTokens(JSON.stringify(dto)),
          () => this.aiInsightsService.analyze(stats, dto.reportType, model),commit)
      : this.generateReport(userId, dto, model, stats);
    this.pendingReports.set(pendingKey, work);
    try {
      const response = await work;
      if (!reportDb && !response.fallbackReason) this.dedupe.set(dedupeKey, { statsKey, response });
      return response;
    } finally {
      this.pendingReports.delete(pendingKey);
    }
  }

  private async generateReport(
    userId: string,
    dto: AiAnalyzeResponsesDto,
    model: SurveyModel,
    stats: Awaited<ReturnType<ResponsesService['getSurveyStats']>>,
  ) {
    const result = await this.aiInsightsService.analyze(stats, dto.reportType, model);
    // Post-generation side-effects: usage tracking + report persistence.
    // These are value-add steps — a failure must not prevent the caller from
    // receiving the generated insights (use allSettled so one failure doesn't
    // cancel the others, and log each failure for observability).
    // Keep the previous report if the model failed or no answers qualified.
    const shouldSave = !result.fallbackReason || result.fallbackReason === 'low_sample';
    const [usageResult, tokenResult, saveResult] = await Promise.allSettled([
      result.fallbackReason ? undefined : this.aiUsageService.incrementUsage(userId, 'analyze_responses'),
      result.fallbackReason
        ? undefined
        : this.aiUsageService.incrementTokenUsage(userId, AiUsageService.estimateTokens(JSON.stringify(dto))),
      shouldSave
        ? this.aiReportStore.save(
            dto.surveyId,
            reportSlot(dto.reportType, SurveyModelSchema.safeParse(result.model).data ?? model),
            result,
          )
        : undefined,
    ]);
    if (usageResult.status === 'rejected') {
      this.logger.error('incrementUsage failed (non-fatal)', usageResult.reason);
    }
    if (tokenResult.status === 'rejected') {
      this.logger.error('incrementTokenUsage failed (non-fatal)', tokenResult.reason);
    }
    if (saveResult.status === 'rejected') {
      this.logger.error('aiReportStore.save failed (non-fatal)', saveResult.reason);
    }
    const generatedAt = new Date();
    return {
      ...result,
      generatedAt: generatedAt.toISOString(),
      persisted: shouldSave && saveResult.status === 'fulfilled',
    };
  }

  /**
   * 進階統計 AI 解讀。
   * 後端先 deterministic 重算指定分析（同時驗證問卷擁有權），再只把結構化數值交給 LLM 白話解讀。
   * 使用者每次呼叫此 AI 解讀都會耗用 analyze_responses 額度／點數。
   */
  @Post('interpret-statistics')
  @HttpCode(HttpStatus.OK)
  @AiQuota('analyze_responses')
  async interpretStatistics(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body(new ZodValidationPipe(AiInterpretStatisticsSchema)) dto: AiInterpretStatisticsDto,
  ) {
    const prepared = await this.prepareAdvancedAnalysisForAi(dto, req.user.id);
    const interpretation = await this.aiInsightsService.interpretStatistics(
      prepared.label,
      '問卷',
      prepared.result,
    );
    if (!interpretation.unavailable)
      await this.aiUsageService.incrementUsage(req.user.id, 'analyze_responses');
    return {
      analysisType: dto.analysisType,
      chargedFeature: interpretation.unavailable ? null : ('analyze_responses' as const),
      result: prepared.result,
      ...interpretation,
    };
  }

  private async prepareAdvancedAnalysisForAi(
    dto: AiInterpretStatisticsDto,
    userId: string,
  ): Promise<{ label: string; result: unknown }> {
    switch (dto.analysisType) {
      case 'cross_tab':
        return {
          label: '交叉分析（交叉表與 Cramér’s V 關聯強度）',
          result: await this.analyticsService.getCrossTab(dto.surveyId, userId, dto.questionA, dto.questionB),
        };
      case 'scale_reliability':
        return {
          label: "信度分析（Cronbach's α）",
          result: await this.analyticsService.getScaleReliability(
            dto.surveyId,
            userId,
            dto.questionIds,
            dto.reverseQuestionIds,
          ),
        };
      case 'nps':
        return {
          label: 'NPS 淨推薦值',
          result: await this.analyticsService.getNps(dto.surveyId, userId, dto.questionId),
        };
      case 'correlation':
        return {
          label: '相關性分析（Pearson r）',
          result: await this.analyticsService.getCorrelation(
            dto.surveyId,
            userId,
            dto.questionA,
            dto.questionB,
          ),
        };
      case 'group_comparison':
        return {
          label: '差異性分析（t 檢定 / 單因子變異數分析）',
          result: await this.analyticsService.getGroupComparison(
            dto.surveyId,
            userId,
            dto.ratingQuestionId,
            dto.groupQuestionId,
          ),
        };
      case 'regression':
        return {
          label: '複迴歸分析',
          result: await this.analyticsService.getRegression(
            dto.surveyId,
            userId,
            dto.dependentId,
            dto.independentIds,
          ),
        };
      case 'segmentation':
        return {
          label: '回答者分群分析（k-means）',
          result: await this.analyticsService.getSegmentation(dto.surveyId, userId, dto.k ?? 3),
        };
    }
  }

  @Get('analyze-responses/history')
  @Header('Cache-Control', 'private, no-store')
  async reportHistory(
    @Req() req: Request & { user: AuthenticatedUser },
    @Query(new ZodValidationPipe(AiAnalyzeResponsesSchema.extend({
      page: z.coerce.number().int().min(0).max(100000).default(0),
    }).strict())) query: AiAnalyzeResponsesDto & { page:number },
  ) {
    if (!(process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true'))
      return {items: [], more: false};
    return this.aiReportStore.versions(req.user.id,query.surveyId,reportSlot(query.reportType,query.model),query.page);
  }

  /** 讀取已保存的 AI 分析報告(不耗 AI 額度);未生成過回 {report: null} */
  @Get('analyze-responses/saved')
  @Header('Cache-Control', 'private, no-store')
  async getSavedReport(
    @Req() req: Request & { user: AuthenticatedUser },
    @Query(new ZodValidationPipe(AiAnalyzeResponsesSchema)) query: AiAnalyzeResponsesDto,
  ) {
    const saved = await this.aiReportStore.getSaved(
      req.user.id,
      query.surveyId,
      reportSlot(query.reportType, query.model),
    );
    if (!saved) return { report: null };
    return {
      report: saved.payload,
      generatedAt: saved.generatedAt.toISOString(),
    };
  }

  /** 批次 AI 統計解讀成本預覽（不耗額度）。前端在送出批次前用此確認費用。 */
  @Get('interpret-statistics/batch/cost-preview')
  @UseGuards(JwtAuthGuard)
  async batchCostPreview(
    @Req() req: Request & { user: AuthenticatedUser },
    @Query(new ZodValidationPipe(z.object({ count: z.coerce.number().int().min(1).max(7) })))
    query: { count: number },
  ) {
    return this.aiUsageService.checkBatchCost(req.user.id, query.count);
  }

  /**
   * 批次 AI 統計解讀。最多 7 項，額度不足自動以積分補差（每項 10 點）。
   * 不掛 @AiQuota；自行做成本檢查與扣費。
   */
  @Post('interpret-statistics/batch')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  async interpretStatisticsBatch(
    @Req() req: Request & { user: AuthenticatedUser },
    @Body(new ZodValidationPipe(InterpretStatisticsBatchSchema)) dto: InterpretStatisticsBatchDto,
  ) {
    const userId = req.user.id;
    const count = dto.analyses.length;

    const preview = await this.aiUsageService.checkBatchCost(userId, count);
    if (!preview.canProceed) {
      throw new UnprocessableEntityException({
        message: '積分不足',
        needed: preview.pointsRequired,
        available: preview.pointsAvailable,
      });
    }

    const prepared = await Promise.all(
      dto.analyses.map((analysis) => this.prepareAdvancedAnalysisForAi(analysis, userId)),
    );

    const interpretations = await Promise.all(
      prepared.map((p) => this.aiInsightsService.interpretStatistics(p.label, '問卷', p.result)),
    );

    if (interpretations.some((item) => item.unavailable)) {
      throw new ServiceUnavailableException('本批 AI 解讀未完成，未扣除額度或點數。');
    }
    await this.aiUsageService.deductBatchCost(userId, preview.aiCovered, preview.pointsCovered);

    const results = dto.analyses.map((analysis, i) => {
      const { interpretation, caveats, generatedAt, model, requestedModel } = interpretations[i];
      const summaryMatch = interpretation.match(/^[^。.！!？?]+[。.！!？?]?/);
      const summary = summaryMatch ? summaryMatch[0].trim() : interpretation.slice(0, 80);
      return {
        analysisType: analysis.analysisType,
        params: analysis,
        result: prepared[i].result,
        interpretation,
        model,
        requestedModel,
        summary,
        caveats,
        generatedAt,
        costType: (i < preview.aiCovered ? 'ai' : 'points') as 'ai' | 'points',
      };
    });

    return {
      results,
      aiUsed: preview.aiCovered,
      pointsUsed: preview.pointsRequired,
    };
  }
}
