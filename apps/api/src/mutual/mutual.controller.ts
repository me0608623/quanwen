import {
  Controller, Header, StreamableFile, UploadedFile, UseInterceptors, ParseUUIDPipe,
  Get,
  Post,
  Body,
  Param,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_PROOF } from './proof-image';
import type { Request } from 'express';
import { z } from 'zod';
import { MutualService } from './mutual.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';

import { AnswerSchema } from '../responses/dto/submit-response.dto';

const SubmitMutualSchema = z.object({
  answers: z.array(AnswerSchema).max(100),
});

type SubmitMutualDto = z.infer<typeof SubmitMutualSchema>;

const MatchByCodeSchema = z.object({
  code: z.string().min(1).max(100),
});

@Controller('mutual')
@UseGuards(JwtAuthGuard)
export class MutualController {
  constructor(private readonly mutual: MutualService) {}

  /** GET /mutual — 我的所有互惠配對 */
  @Get()
  listMine(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.listMyPairs(user.id);
  }

  /** GET /mutual/pool-stats — 配對池統計 */
  @Get('pool-stats')
  poolStats(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.getPoolStats(user.id);
  }

  /** GET /mutual/my-stats — 我的互惠累計統計 */
  @Get('my-stats')
  myStats(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.getMyStats(user.id);
  }

  /** GET /mutual/pool — 可手動選取的互惠問卷配對池 */
  @Get('pool')
  pool(@Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    if (req.query.paged === '1' || req.query.cursor !== undefined) {
      return this.mutual.poolPage(user.id, req.query.cursor);
    }
    return this.mutual.listAvailablePool(user.id);
  }

  /** POST /mutual/match-by-code — 用互惠編號或問卷 ID 指定配對 */
  @Post('match-by-code')
  @HttpCode(HttpStatus.CREATED)
  matchByCode(
    @Req() req: Request,
    @Body(new ZodValidationPipe(MatchByCodeSchema)) dto: z.infer<typeof MatchByCodeSchema>,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.matchByCode(user.id, dto.code);
  }

  /** GET /mutual/:id — 配對詳情 + 要填的對方問卷 */
  @Get(':id')
  getOne(@Param('id') id: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.getPairWithSurvey(id, user.id);
  }

  /** POST /mutual/:id/submit — 提交對方問卷的填答 */
  @Post(':id/submit')
  @HttpCode(HttpStatus.CREATED)
  submit(
    @Param('id') id: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(SubmitMutualSchema)) dto: SubmitMutualDto,
  ) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.submitMutualResponse(id, user.id, dto.answers);
  }

  /** POST /mutual/re-enqueue/:surveyId — 把現有 mutual 問卷重新放回 waiting 池 */
  @Post('re-enqueue/:surveyId')
  @HttpCode(HttpStatus.CREATED)
  reEnqueue(@Param('surveyId') surveyId: string, @Req() req: Request) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.reEnqueueSurvey(user.id, surveyId);
  }

  /** POST /mutual/:id/proof — 外部連結互惠: 上傳完成截圖 */
  @Post(':id/proof/image')
  @UseInterceptors(FileInterceptor('image', {limits:{ fileSize: MAX_PROOF, files:1, fields:0, parts:2 }}))
  upload(@Req() req: Request, @Param('id', ParseUUIDPipe) id:string, @UploadedFile() file?: {buffer:Buffer}) {
    return this.mutual.submitImage(id,(req.user as AuthenticatedUser).id,file?.buffer);
  }

  @Get(':id/proof/:side')
  @Header('Cache-Control','private, no-store')
  @Header('X-Content-Type-Options','nosniff')
  async image(@Req() req: Request, @Param('id', ParseUUIDPipe) id:string, @Param('side') side:string) {
    const image = await this.mutual.readImage(id,(req.user as AuthenticatedUser).id, side);
    return new StreamableFile(image,{type:'image/webp'});
  }

  @Post(':id/proof')
  @HttpCode(HttpStatus.OK)
  submitProof(
    @Param('id') id: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(z.object({ proofUrl: z.string().url().max(2000).refine(u => /^https?:\/\//i.test(u), { message: 'proofUrl 必須使用 http 或 https 協議' }) }))) dto: { proofUrl: string },
  ) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.submitProof(id, user.id, dto.proofUrl);
  }

  /** POST /mutual/:id/rate — 互評對方信譽 (1-5) */
  @Post(':id/rate')
  @HttpCode(HttpStatus.OK)
  rate(
    @Param('id') id: string,
    @Req() req: Request,
    @Body(new ZodValidationPipe(z.object({ rating: z.number().int().min(1).max(5) }))) dto: { rating: number },
  ) {
    const user = req.user as AuthenticatedUser;
    return this.mutual.rateOther(id, user.id, dto.rating);
  }
}
