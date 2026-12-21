import { Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { reportOptions, businessReport } from './business-report';
import { businessPdf } from './business-pdf';
import { Controller, Get, Header, Inject, NotFoundException, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb } from '../db';
import { RUSH_TIERS, applyRushMultiplier, type DeadlineTier } from '../surveys/publish-contract';
import { limits } from '../wallet/guarantee-policy';
import { WalletService } from '../wallet/wallet.service';
import { publisher, type Publisher } from './enterprises';
import { pilotEnabled } from './pilot-access';

type Request = { user: Publisher };
export const baseReward = z
  .string()
  .regex(/^(0|[1-9]\d{0,3})$/)
  .transform(Number)
  .pipe(z.number().max(1000));
function authorize(user: Publisher) {
  if (!pilotEnabled()) throw new NotFoundException();
  return publisher(user);
}

@Controller('promotions/business')
@UseGuards(JwtAuthGuard)
export class BusinessController {
  constructor(
    @Inject(DB) private readonly db: AppDb,
    @Inject(WalletService) private readonly wallet: WalletService,
  ) {}

  @Get('plans')
  @Header('Cache-Control', 'private, no-store')
  plans(@Req() { user }: Request, @Query('reward', new ZodValidationPipe(baseReward)) reward: number) {
    authorize(user);
    // Use the same rounding and fee configuration as the publication transaction.
    return (Object.keys(RUSH_TIERS) as DeadlineTier[])
      .filter((tier) => reward > 0 || tier === 'standard')
      .map((tier) => {
        const unitReward = applyRushMultiplier(reward, tier);
        return {
          tier,
          days: reward ? RUSH_TIERS[tier].days : null,
          unitReward,
          fee: this.wallet.unitCostFor(unitReward) - unitReward,
          ceiling: tier === 'critical' ? limits.perSurvey : null,
        };
      });
  }

  @Get('campaigns')
  @Header('Cache-Control', 'private, no-store')
  campaigns(@Req() { user }: Request) {
    return reportOptions(this.db, authorize(user));
  }

  @Get('report.pdf')
  @Throttle({ medium: { limit: 8, ttl: 60000 } })
  async report(
    @Req() { user }: Request,
    @Query('survey', new ZodValidationPipe(z.union([z.literal('all'), z.string().uuid()]))) survey: string,
    @Res() res: Response,
  ) {
    const data = await businessReport(this.db, authorize(user), survey);
    const file = await businessPdf(data);
    res
      .set({
        'Cache-Control': 'private, no-store',
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="quanwen-business.pdf"',
      })
      .send(file);
  }
}
