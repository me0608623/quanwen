import {
  BadRequestException,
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
} from '@nestjs/common';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { Campaigns, createInput, manualInput } from './campaigns';
import { configured, publicForm } from './google-client';
import { AiAuditModule } from '../ai-audit/ai-audit.module';
import { AiModule } from '../ai/ai.module';
import { ExternalInsights, insightInput } from './external-insights';
import { StatisticsStore, importInput } from './statistics-store';
import { GoogleSync } from './google-sync';
type Member = { user: { id: string } };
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
    private readonly stats: StatisticsStore,
    private readonly insights: ExternalInsights,
  ) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() r: Member, @Query(new ZodValidationPipe(query)) q: z.infer<typeof query>) {
    return { google: configured(), items: await this.campaigns.list(r.user.id, q.view === 'mine', q.id) };
  }
  @Post()
  create(@Req() r: Member, @Body(new ZodValidationPipe(createInput)) d: z.infer<typeof createInput>) {
    if (d.google) {
      publicForm(d.link);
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
    return this.stats.import(r.user.id, id, d.table);
  }
  @Post(':id/insights')
  @Header('Cache-Control', 'private, no-store')
  analyze(
    @Req() r: Member,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(insightInput)) d: z.infer<typeof insightInput>,
  ) {
    return this.insights.make(r.user.id, id, d);
  }
  @Post(':id/sync') sync(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.forms.sync(id, r.user.id);
  }
  @Post(':id/disconnect') disconnect(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.forms.disconnect(r.user.id, id);
  }
  @Post(':id/ticket') ticket(@Req() r: Member, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.issue(r.user.id, id);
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
  providers: [Campaigns, GoogleSync, StatisticsStore, ExternalInsights],
})
export class ExternalModule {}
