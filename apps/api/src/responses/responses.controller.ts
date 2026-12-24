import { Impression } from '../growth/allocation';
import { TaskJourney, stageFor } from '../growth/task-journey';
import { districts } from '../profile/districts';
import { readPosition } from '../profile/area';
import {
  Controller, ParseUUIDPipe,
  Get,
  Post,
  Body,
  Param,
  Query,
  Res,
  Header,
  Headers,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response as ExpressResponse } from 'express';
import { ListInput } from './unfinished';
import { FillCommand } from './fill-draft.store';
import { ResponsesService } from './responses.service';
import { RespondentAssistantService } from './respondent-assistant.service';
import { AppealsService } from './appeals.service';
import { ReputationService } from './reputation.service';
import { ExportService } from './export.service';
import { AiInsightsService } from '../surveys/ai-insights.service';
import { SurveyLotteryService } from '../surveys/survey-lottery.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SubmitResponseSchema, SubmitResponseDto } from './dto/submit-response.dto';
import { z } from 'zod';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';

const CreateAppealSchema = z.object({
  reason: z.string().min(5).max(2000),
});
type CreateAppealDto = z.infer<typeof CreateAppealSchema>;

const ReportLotteryIssueSchema = z.object({ note: z.string().trim().min(5).max(1000) });
type ReportLotteryIssueDto = z.infer<typeof ReportLotteryIssueSchema>;

// ─── 受試者用（前綴 /tasks）────────────────────────────────────────────────────

@Controller('tasks')
@UseGuards(JwtAuthGuard)
export class TasksController {
  constructor(
    private readonly journey: TaskJourney,
    private readonly responsesService: ResponsesService,
    private readonly respondentAssistant: RespondentAssistantService,
    private readonly appeals: AppealsService,
    private readonly reputation: ReputationService,
    private readonly surveyLottery: SurveyLotteryService,
  ) {}

  /** GET /tasks?category=... — 可填問卷列表（依受眾媒合 + optional category 篩選） */
  @Get()
  @Header('Cache-Control','private, no-store')
  getAvailable(@Req() req: Request, @Query('category') category?: string) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.getRecommendedSurveys(user.id, category, readPosition(req.get('x-qw-position')));
  }

  @Post('recommendations')
  @HttpCode(204)
  @Throttle({ short:{ttl:1000,limit:12}, medium:{ttl:60000,limit:120} })
  picked(@Req() req: Request, @Body(new ZodValidationPipe(Impression)) input: z.infer<typeof Impression>) {
    return this.journey.picked(req.user as AuthenticatedUser, input);
  }

  @Get('districts')
  districts() { return districts; }

  /** GET /tasks/lottery-winnings — 自己的中獎與履約案件 */
  @Get('lottery-winnings')
  getMyLotteryWinnings(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.surveyLottery.getMyWinnings(user.id);
  }

  /** GET /tasks/lottery-results — 自己參與過的全部抽獎結果 */
  @Get('lottery-results')
  getMyLotteryResults(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.surveyLottery.getMyLotteryResults(user.id);
  }

  /** POST /tasks/lottery-winnings/:id/confirm-receipt — 中獎者確認收到獎品 */
  @Post('lottery-winnings/:id/confirm-receipt')
  @HttpCode(HttpStatus.OK)
  confirmLotteryReceipt(@Param('id') id: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.surveyLottery.confirmReceipt(id, user.id);
  }

  /** POST /tasks/lottery-winnings/:id/report-issue — 中獎者回報尚未收到獎品 */
  @Post('lottery-winnings/:id/report-issue')
  @HttpCode(HttpStatus.OK)
  reportLotteryIssue(
    @Param('id') id: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(ReportLotteryIssueSchema)) dto: ReportLotteryIssueDto,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.surveyLottery.reportIssue(id, user.id, dto.note);
  }

  /** GET /tasks/category-counts — 各 category 的可填問卷計數 */
  @Get('category-counts')
  getCategoryCounts(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.getCategoryCounts(user.id, readPosition(req.get('x-qw-position')));
  }

  /** GET /tasks/history — 自己的填答紀錄 */
  @Get('history')
  getMyResponses(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.getMyResponses(user.id);
  }

  /** GET /tasks/appeals — 自己的申訴狀態列表（Phase 6）*/
  @Get('appeals')
  getMyAppeals(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.appeals.getMyAppeals(user.id);
  }

  /** GET /tasks/reputation/history — 信譽分趨勢（Phase 7.2）*/
  @Get('reputation/history')
  getMyReputationHistory(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.reputation.getHistory(user.id, 20);
  }

  /** POST /tasks/responses/:id/appeal — 對 rejected 填答申訴（Phase 6）*/
  @Post('responses/:id/appeal')
  @HttpCode(HttpStatus.CREATED)
  createAppeal(
    @Param('id') id: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(CreateAppealSchema)) dto: CreateAppealDto,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.appeals.createAppeal(id, user.id, dto.reason);
  }

  /** GET /tasks/assistant — AI 推薦最適合的問卷 + 賺更多技巧 */
  @Get('assistant')
  getAssistant(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.respondentAssistant.recommend(user.id);
  }

  @Post('visit')
  @HttpCode(HttpStatus.NO_CONTENT)
  visit(@Req() req: Request, @Body(new ZodValidationPipe(z.object({}).strict())) _empty: object) {
    return this.journey.visit(req.user as AuthenticatedUser);
  }

  @Post('drafts')
  @HttpCode(HttpStatus.OK)
  unfinished(@Req() req: Request, @Body(new ZodValidationPipe(ListInput)) input: ListInput) {
    return this.responsesService.unfinished(input, (req.user as AuthenticatedUser).id);
  }

  /** GET /tasks/:id — 公開問卷詳情（含題目） */
  @Get(':id')
  @Header('Cache-Control','private, no-store')
  async getPublic(@Param('id') id: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser | undefined;
    const form = await this.responsesService.getPublicSurvey(id, user?.id, undefined, readPosition(req.get('x-qw-position')));
    if (user && !form.alreadySubmitted && form.questions.length) void this.journey.record(user, id, 0);
    return form;
  }

  @Post(':id/draft')
  @HttpCode(HttpStatus.OK)
  async draft(@Param('id') id: string, @Req() req: Request,
    @Body(new ZodValidationPipe(FillCommand)) command: FillCommand) {
    const user = req.user as AuthenticatedUser;
    const saved = await this.responsesService.fillDraft(id, command, user.id, undefined, readPosition(req.get('x-qw-position')));
    if (command.op === 'save' && command.snapshot && 'revision' in saved && saved.revision === command.revision) {
      void this.journey.record(user, id, stageFor(command.snapshot.progress));
    }
    return saved;
  }

  @Get(':id/receipt')
  @Header('Cache-Control', 'private, no-store')
  receipt(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.responsesService.receipt(id, (req.user as AuthenticatedUser).id);
  }

  /** POST /tasks/:id/submit — 提交填答 */
  @Post(':id/submit')
  @HttpCode(HttpStatus.CREATED)
  submit(
    @Param('id') id: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(SubmitResponseSchema)) dto: SubmitResponseDto,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.submitResponse(id, user.id, dto, user.id, readPosition(req.get('x-qw-position')));
  }

}

const ANON_TOKEN_MAX_LENGTH = 256;

@Controller('public/tasks')
export class PublicTasksController {
  constructor(private readonly responsesService: ResponsesService, private readonly lottery: SurveyLotteryService) {}

  @Get(':id/receipt')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ short: { ttl: 1000, limit: 3 }, medium: { ttl: 60_000, limit: 30 } })
  receipt(@Param('id', ParseUUIDPipe) id: string, @Headers('x-anon-token') token?: string) {
    if (!token || token.length > ANON_TOKEN_MAX_LENGTH) throw new ForbiddenException();
    return this.responsesService.receipt(id, undefined, token.trim());
  }

  @Get(':id/lottery-proof')
  proof(@Param('id', ParseUUIDPipe) id:string) { return this.lottery.proof(id); }

  @Post('drafts')
  @HttpCode(HttpStatus.OK)
  unfinished(@Headers('x-anon-token') token: string | undefined,
    @Body(new ZodValidationPipe(ListInput)) input: ListInput) {
    return this.responsesService.unfinished(input, undefined, token);
  }

  @Get(':id')
  @Header('Cache-Control','private, no-store')
  getPublic(
    @Param('id') id: string,
    @Headers('x-anon-token') anonToken: string | undefined,
  ) {
    const token = (anonToken ?? '').trim().slice(0, ANON_TOKEN_MAX_LENGTH);
    return this.responsesService.getPublicSurvey(id, undefined, token || undefined);
  }

  @Post(':id/draft')
  @HttpCode(HttpStatus.OK)
  @Throttle({ short: { ttl: 1000, limit: 5 }, medium: { ttl: 60_000, limit: 90 } })
  draft(@Param('id') id: string, @Headers('x-anon-token') token: string | undefined,
    @Body(new ZodValidationPipe(FillCommand)) command: FillCommand) {
    if (!token || token.length > ANON_TOKEN_MAX_LENGTH) throw new ForbiddenException();
    return this.responsesService.fillDraft(id, command, undefined, token.trim());
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ short: { ttl: 1000, limit: 2 }, medium: { ttl: 60_000, limit: 10 } })
  submitPublic(
    @Param('id') id: string,
    @Headers('x-anon-token') anonToken: string | undefined,
    @Body(new ZodValidationPipe(SubmitResponseSchema)) dto: SubmitResponseDto,
  ) {
    const token = (anonToken ?? '').trim();
    if (token.length > ANON_TOKEN_MAX_LENGTH) {
      throw new BadRequestException('x-anon-token exceeds maximum length');
    }
    return this.responsesService.submitPublicResponse(id, dto, token || undefined);
  }
}

// ─── 問券方統計（掛在 /surveys/:id/stats）──────────────────────────────────────

@Controller('surveys')
@UseGuards(JwtAuthGuard)
export class ResponsesController {
  constructor(
    private readonly responsesService: ResponsesService,
    private readonly aiInsights: AiInsightsService,
    private readonly exportSvc: ExportService,
  ) {}

  @Get(':id/attachments')
  @Header('Cache-Control','private, no-store')
  attachments(@Param('id',ParseUUIDPipe) id:string, @Req() req:Request,
    @Query('questionId',ParseUUIDPipe) questionId:string, @Query('page') page='1') {
    return this.responsesService.attachments(id,(req.user as AuthenticatedUser).id,questionId,
      /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1);
  }

  /** GET /surveys/:id/respondents — 受訪者清單（匿名化 token） */
  @Get(':id/respondents')
  getRespondents(
    @Param('id') id: string,
    @Req() req: Request,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.getRespondents(
      id,
      user.id,
      page ? parseInt(page, 10) : 1,
      pageSize ? parseInt(pageSize, 10) : 20,
    );
  }

  /** GET /surveys/:id/stats — 問券方查看填答統計 */
  @Get(':id/conversion')
  @Header('Cache-Control', 'private, no-store')
  conversion(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.responsesService.conversion(id, (req.user as AuthenticatedUser).id);
  }

  @Get(':id/stats')
  getStats(@Param('id') id: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.getSurveyStats(id, user.id);
  }

  /** GET /surveys/:id/ai-insights?type=simple|detailed — AI 生成的填答洞察報告 */
  @Get(':id/ai-insights')
  async getAiInsights(
    @Param('id') id: string,
    @Req() req: Request,
    @Query('type') type?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const reportType = type === 'detailed' ? 'detailed' : 'simple';
    const stats = await this.responsesService.getSurveyStats(id, user.id);
    return this.aiInsights.analyze(stats, reportType);
  }

  /** GET /surveys/:id/questions/:qid/sentiment — 開放題情緒分析 */
  @Get(':id/questions/:qid/sentiment')
  async getQuestionSentiment(
    @Param('id') surveyId: string,
    @Param('qid') questionId: string,
    @Req() req: Request,
  ) {
    const user = req.user as AuthenticatedUser;
    const stats = await this.responsesService.getSurveyStats(surveyId, user.id);
    const q = stats.questionStats.find((x: { questionId: string }) => x.questionId === questionId);
    if (!q) throw new ForbiddenException('題目不存在或無權存取');
    const texts = q.sentimentEligible ? (q.sampleTexts ?? []).filter(t => t.trim()) : [];
    return this.aiInsights.analyzeTextSentiment(q.title, texts);
  }

  /** GET /surveys/:id/analyze/sentiment?questionId=<qid> — 逐筆回應情緒 badges */
  @Get(':id/analyze/sentiment')
  async getResponseSentiments(
    @Param('id') surveyId: string,
    @Query('questionId') questionId: string | undefined,
    @Req() req: Request,
  ) {
    if (!questionId) {
      throw new BadRequestException('缺少 questionId 查詢參數');
    }
    const user = req.user as AuthenticatedUser;
    const answers = await this.responsesService.getTextAnswersForQuestion(
      surveyId,
      questionId,
      user.id,
    );
    return this.aiInsights.analyzeResponseSentiments(surveyId, questionId, answers);
  }

  /** GET /surveys/:id/analyze/cross-tab?field=gender|ageRange — 情緒 × 人口統計交叉分析 */
  @Get(':id/analyze/cross-tab')
  analyzeCrossTab(
    @Param('id') id: string,
    @Req() req: Request,
    @Query('field') field?: string,
  ) {
    if (field !== 'gender' && field !== 'ageRange') {
      throw new BadRequestException('field must be one of: gender, ageRange');
    }
    const user = req.user as AuthenticatedUser;
    return this.responsesService.analyzeSentimentCrossTab(id, user.id, field);
  }

  /** GET /surveys/:id/trend — 近 30 天每日填答趨勢 */
  @Get(':id/trend')
  getTrend(@Param('id') id: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.responsesService.getSurveyTrend(id, user.id);
  }

  @Get(':id/research.docx')
  async word(@Param('id') id:string,@Req() req:Request,@Res() res:ExpressResponse) {
    const file=await this.exportSvc.generatePublication(id,(req.user as AuthenticatedUser).id,'word');
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Disposition','attachment; filename="research.docx"');
    res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(file);
  }

  @Get(':id/dataset.sav')
  async dataset(@Param('id') id:string,@Req() req:Request,@Res() res:ExpressResponse) {
    const file=await this.exportSvc.generateSpss(id,(req.user as AuthenticatedUser).id);
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Disposition','attachment; filename="dataset.sav"');
    res.type('application/octet-stream').send(file);
  }

  @Get(':id/research.pdf')
  async research(@Param('id') id:string,@Req() req:Request,@Res() res:ExpressResponse) {
    const file=await this.exportSvc.generatePublication(id,(req.user as AuthenticatedUser).id,'research');
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Disposition','attachment; filename="research.pdf"');
    res.type('application/pdf').send(file);
  }

  @Get(':id/briefing.pptx')
  async slides(@Param('id') id:string,@Req() req:Request,@Res() res:ExpressResponse) {
    const file=await this.exportSvc.generatePublication(id,(req.user as AuthenticatedUser).id,'slides');
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Disposition','attachment; filename="briefing.pptx"');
    res.type('application/vnd.openxmlformats-officedocument.presentationml.presentation').send(file);
  }

  /** GET /surveys/:id/export.pdf — Phase R PDF stats 報表 */
  @Get(':id/export.pdf')
  async exportPdf(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
  ) {
    const user = req.user as AuthenticatedUser;
    const buf = await this.exportSvc.generateStatsPdf(id, user.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="survey_${id}_report.pdf"`);
    res.send(buf);
  }

  /** GET /surveys/:id/export.xlsx — Phase R Excel raw responses（含 quality column） */
  @Get(':id/export.xlsx')
  async exportXlsx(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
    @Query('clean') clean?: string,
    @Query('minScore') minScore?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const isClean = clean === '1' || clean === 'true';
    const buf = await this.exportSvc.generateResponsesExcel(id, user.id, {
      cleanOnly: isClean,
      minQualityScore: minScore ? Number(minScore) : undefined,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const suffix = isClean ? '_clean' : '';
    res.setHeader('Content-Disposition', `attachment; filename="survey_${id}_responses${suffix}.xlsx"`);
    res.send(buf);
  }

  /** GET /surveys/:id/export.stats.xlsx — JASP / SPSS 友善統計軟體匯入格式 */
  @Get(':id/export.stats.xlsx')
  async exportStatSoftwareXlsx(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
    @Query('clean') clean?: string,
    @Query('minScore') minScore?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const isClean = clean === '1' || clean === 'true';
    const buf = await this.exportSvc.generateStatSoftwareExcel(id, user.id, {
      cleanOnly: isClean,
      minQualityScore: minScore ? Number(minScore) : undefined,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const suffix = isClean ? '_clean' : '';
    const safeId = id.replace(/[^a-zA-Z0-9\-_]/g, '');
    res.setHeader('Content-Disposition', `attachment; filename="survey_${safeId}_jasp_spss${suffix}.xlsx"`);
    res.send(buf);
  }

  /** GET /surveys/:id/export.responses.json — 匯出結構化 JSON（survey + questions + 每筆 answers） */
  @Get(':id/export.responses.json')
  async exportJson(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
    @Query('clean') clean?: string,
    @Query('minScore') minScore?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const isClean = clean === '1' || clean === 'true';
    const data = await this.responsesService.exportSurveyResponsesJson(id, user.id, {
      cleanOnly: isClean,
      minQualityScore: minScore ? Number(minScore) : undefined,
    });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const suffix = isClean ? '_clean' : '';
    res.setHeader('Content-Disposition', `attachment; filename="survey_${id}_responses${suffix}.json"`);
    res.send(JSON.stringify(data, null, 2));
  }

  /** GET /surveys/:id/export.stream.csv — 串流匯出（去識別化 + 防注入；數千份不爆記憶體）*/
  @Get(':id/export.stream.csv')
  async exportStreamCsv(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
    @Query('clean') clean?: string,
    @Query('minScore') minScore?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const isClean = clean === '1' || clean === 'true';
    // Sanitize id before embedding in header value to prevent response-splitting
    const safeId = id.replace(/[^a-zA-Z0-9\-_]/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const suffix = isClean ? '_clean' : '';
    res.setHeader('Content-Disposition', `attachment; filename="survey_${safeId}_responses${suffix}_stream.csv"`);
    await this.exportSvc.streamResponsesCsv(id, user.id, res, {
      cleanOnly: isClean,
      minQualityScore: minScore ? Number(minScore) : undefined,
    });
  }

  /** GET /surveys/:id/export.stream.md — 串流匯出 Markdown 報告（聚合摘要）*/
  @Get(':id/export.stream.md')
  async exportStreamMd(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
  ) {
    const user = req.user as AuthenticatedUser;
    const safeId = id.replace(/[^a-zA-Z0-9\-_]/g, '');
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="survey_${safeId}_report.md"`);
    await this.exportSvc.streamResponsesMarkdown(id, user.id, res);
  }

  /** GET /surveys/:id/export.stream.xlsx — 串流匯出 Excel（去識別化 + 批次）*/
  @Get(':id/export.stream.xlsx')
  async exportStreamXlsx(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
    @Query('clean') clean?: string,
    @Query('minScore') minScore?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const isClean = clean === '1' || clean === 'true';
    const safeId = id.replace(/[^a-zA-Z0-9\-_]/g, '');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const suffix = isClean ? '_clean' : '';
    res.setHeader('Content-Disposition', `attachment; filename="survey_${safeId}_responses${suffix}_stream.xlsx"`);
    await this.exportSvc.streamResponsesXlsx(id, user.id, res, {
      cleanOnly: isClean,
      minQualityScore: minScore ? Number(minScore) : undefined,
    });
  }

  /** GET /surveys/:id/export — 匯出 CSV */
  @Get(':id/export')
  async exportCsv(
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: ExpressResponse,
    @Query('clean') clean?: string,
    @Query('minScore') minScore?: string,
  ) {
    const user = req.user as AuthenticatedUser;
    const isClean = clean === '1' || clean === 'true';
    const csv = await this.responsesService.exportSurveyResponsesCsv(id, user.id, {
      cleanOnly: isClean,
      minQualityScore: minScore ? Number(minScore) : undefined,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const suffix = isClean ? '_clean' : '';
    res.setHeader('Content-Disposition', `attachment; filename="survey_${id}_responses${suffix}.csv"`);
    res.send('\uFEFF' + csv); // BOM for Excel 相容
  }

}
