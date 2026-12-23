import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Get,
  Header,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { Campaigns, createInput, manualInput } from './campaigns';
import { configured, publicForm } from './google-client';
import { AiAuditModule } from '../ai-audit/ai-audit.module';
import { AiModule } from '../ai/ai.module';
import { ReportQueue } from '../ai/report-queue';
import { ExternalInsights, insightInput } from './external-insights';
import { StatisticsStore, importInput } from './statistics-store';
import { interpret } from './interpret';
import { studyInput } from './study';
import { studyFile, fileInput, readout, contentTypes } from './study-files';
import { Economy } from './economy';
import { GoogleSync } from './google-sync';
import { Review, message, ticketInput, verdict } from './review';
type Member = { user: { id: string; role: string } };
const editor = z.object({ editor: z.string().trim().max(1500) }).strict();
const callback = z
  .object({ state: z.string().regex(/^[a-f0-9]{64}$/), code: z.string().min(1).max(4096) })
  .strict();
const query = z.object({ view: z.enum(['mine', 'join']), id: z.string().uuid().optional() }).strict();

@Controller('external')
@UseGuards(JwtAuthGuard)
export class ExternalController {
  constructor(
    private readonly campaigns: Campaigns,
    private readonly forms: GoogleSync,
    private readonly economy: Economy,
    private readonly stats: StatisticsStore,
    private readonly review: Review,
    private readonly insights: ExternalInsights,
    private readonly reportQueue: ReportQueue,
  ) {
    reportQueue.register('external', (job,commit) =>
      this.insights.make(job.owner, job.subject, insightInput.parse(job.input),commit));
  }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() r: Member, @Query(new ZodValidationPipe(query)) q: z.infer<typeof query>) {
    return { google: configured(), items: await this.campaigns.list(r.user.id, q.view === 'mine', q.id) };
  }
  @Get('economy')
  @Header('Cache-Control', 'private, no-store')
  monitor(
    @Req() r: Member,
    @Query(new ZodValidationPipe(z.object({ days: z.enum(['1', '7', '30', '90']).default('7') }).strict()))
    q: { days: string },
  ) {
    return this.economy.report(r.user.role, Number(q.days));
  }
  @Post()
  create(@Req() r: Member, @Body(new ZodValidationPipe(createInput)) d: z.infer<typeof createInput>) {
    if (d.google) {
      if (!d.sheet) publicForm(d.link);
      if (!configured()) throw new BadRequestException('預覽站尚未設定 Google 表單授權');
    }
    return this.campaigns.create(r.user.id, d);
  }
  @Post('google/complete')
  complete(@Req() r: Member, @Body(new ZodValidationPipe(callback)) d: z.infer<typeof callback>) {
    return this.forms.complete(r.user.id, d.state, d.code);
  }
  @Post(':id/google')
  connect(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(editor)) d: z.infer<typeof editor>,
  ) {
    return this.forms.start(r.user.id, id, d.editor);
  }
  @Get(':id/health')
  @Header('Cache-Control', 'private, no-store')
  health(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.health(r.user.id, id);
  }
  @Get(':id/conflicts')
  @Header('Cache-Control', 'private, no-store')
  conflicts(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(
      new ZodValidationPipe(
        z.object({ page: z.coerce.number().int().min(0).max(100000).default(0) }).strict(),
      ),
    )
    q: { page: number },
  ) {
    return this.campaigns.conflicts(r.user.id, id, q.page);
  }
  @Post(':id/conflicts/:issue/acknowledge')
  acknowledge(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('issue', ParseUUIDPipe) issue: string,
  ) {
    return this.campaigns.acknowledge(r.user.id, id, issue);
  }
  @Get(':id/statistics')
  @Header('Cache-Control', 'private, no-store')
  statistics(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.stats.get(r.user.id, id);
  }
  @Post(':id/statistics/enable')
  enable(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.stats.enable(r.user.id, id);
  }
  @Post(':id/statistics/import')
  import(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(importInput)) d: z.infer<typeof importInput>,
  ) {
    return this.stats.import(r.user.id, id, d.table, d.batch);
  }
  @Post(':id/study')
  @Header('Cache-Control', 'private, no-store')
  async study(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(studyInput)) d: z.infer<typeof studyInput>,
  ) {
    const { data } = await this.stats.study(r.user.id, id, d);
    return { ...data, guide: interpret(data), findings: readout(data) };
  }
  @Post(':id/export')
  @Header('Cache-Control', 'private, no-store')
  async download(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(fileInput)) d: z.infer<typeof fileInput>,
  ) {
    const study = await this.stats.study(r.user.id, id, d);
    if (d.revision && study.data.revision !== d.revision)
      throw new ConflictException('統計已更新，請重新整理後再匯出。');
    const advice = await this.insights.verified(r.user.id, id, study.data.revision, d.reportId);
    return new StreamableFile(await studyFile(study, d.format, d.style, advice), {
      type: contentTypes[d.format],
      disposition: `attachment; filename="quanwen-${d.scope}.${d.format}"`,
    });
  }
  @Get(':id/reports')
  @Header('Cache-Control', 'private, no-store')
  reports(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(
      new ZodValidationPipe(
        z.object({ page: z.coerce.number().int().min(0).max(100000).default(0) }).strict(),
      ),
    )
    q: { page: number },
  ) {
    return this.stats.history.list(r.user.id, id, q.page);
  }
  @Get(':id/reports/:key')
  @Header('Cache-Control', 'private, no-store')
  async archived(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key', ParseUUIDPipe) key: string,
    @Query(
      new ZodValidationPipe(
        z
          .object({
            format: z.enum(['txt', 'docx', 'xlsx', 'pdf']),
            style: z.enum(['academic', 'business']).default('academic'),
          })
          .strict(),
      ),
    )
    q: { format: 'txt' | 'docx' | 'xlsx' | 'pdf'; style: 'academic' | 'business' },
  ) {
    const f = await this.stats.history.download(r.user.id, id, key, q.format, q.style);
    return new StreamableFile(f.bytes, {
      type: f.type,
      disposition: 'attachment; filename="quanwen-' + key + '.' + q.format + '"',
    });
  }
  @Post('test/report-model')
  @Header('Cache-Control', 'private, no-store')
  probe(
    @Req() r: Member,
    @Body(
      new ZodValidationPipe(
        insightInput.pick({ model: true }).extend({ automatic: z.boolean().optional() }).strict(),
      ),
    )
    args: Pick<z.infer<typeof insightInput>, 'model'> & { automatic?: boolean },
  ) {
    return this.insights.probe(r.user, args.model, args.automatic);
  }
  @Post(':id/insights')
  @Header('Cache-Control', 'private, no-store')
  analyze(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(insightInput)) d: z.infer<typeof insightInput>,
    @Query('background') background?: string,
  ) {
    if(background==='1')return this.reportQueue.submit(r.user.id,'external',id,d);
    return this.insights.make(r.user.id, id, d);
  }
  @Post(':id/replay')
  replay(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.forms.sync(id, r.user.id, true);
  }
  @Post(':id/sync') sync(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.forms.sync(id, r.user.id);
  }
  @Post(':id/disconnect') disconnect(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.forms.disconnect(r.user.id, id);
  }
  @Get('reviews')
  @Header('Cache-Control', 'private, no-store')
  queue(@Req() r: Member) {
    return this.review.queue(r.user);
  }
  @Get(':id/reviews')
  @Header('Cache-Control', 'private, no-store')
  cases(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.review.queue(r.user, id);
  }
  @Post(':id/reviews/:ticket')
  decide(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ticket', ParseUUIDPipe) ticket: string,
    @Body(new ZodValidationPipe(verdict)) d: z.infer<typeof verdict>,
  ) {
    return this.review.decide(r.user, id, ticket, d);
  }
  @Post(':id/appeal')
  appeal(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(message)) d: z.infer<typeof message>,
  ) {
    return this.review.appeal(r.user.id, id, d.note);
  }
  @Post(':id/audit')
  audit(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.review.audit(r.user.id, id);
  }
  @Post(':id/ticket') ticket(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ticketInput)) d: z.infer<typeof ticketInput>,
  ) {
    return this.campaigns.issue(r.user.id, id, d.browser);
  }
  @Post(':id/verify') verify(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(manualInput)) d: z.infer<typeof manualInput>,
  ) {
    return this.campaigns.manual(r.user.id, id, d);
  }
  @Post(':id/finish') finish(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.finish(id, r.user.id);
  }
  @Get(':id/results') results(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.results(r.user.id, id);
  }
}
@Module({
  imports: [AiAuditModule, AiModule],
  controllers: [ExternalController],
  providers: [Economy, Campaigns, GoogleSync, StatisticsStore, ExternalInsights, Review],
})
export class ExternalModule {}
