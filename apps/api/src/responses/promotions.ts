import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Injectable,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb } from '../db';
import { promotions, promotionCaps, surveys, users } from '../db/schema';
import { ResponsesService } from './responses.service';

const base = {
  brand: z.string().trim().min(1).max(40),
  headline: z.string().trim().min(1).max(60),
  copy: z.string().trim().max(160).default(''),
  placement: z.enum(['list', 'complete', 'both']),
  dailyLimit: z.number().int().min(1).max(3),
};

const landingPage = z.string().trim().max(500).url().refine(value => {
  try {
    const url = new URL(value);
    return /^https:\/\//i.test(value) && !url.username && !url.password &&
      url.hostname.includes('.') && !/[\\\s]/.test(value);
  } catch { return false; }
}, '請提供不含帳號密碼的 HTTPS 品牌網址');

export const promotionInput = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('survey'), surveyId: z.string().uuid() }).strict(),
  z.object({ ...base, kind: z.literal('brand'), url: landingPage }).strict(),
]);
const placement = z.object({ placement: z.enum(['list', 'complete']) }).strict();
const status = z.object({ active: z.boolean() }).strict();
type User = Pick<AuthenticatedUser, 'id' | 'role'>;

function publisher(user: User) {
  if (user.role !== 'surveyor' && user.role !== 'admin') throw new ForbiddenException('請使用發卷帳號管理企業廣告');
  return user.id;
}

@Injectable()
export class PromotionsService {
  constructor(@Inject(DB) private readonly db: AppDb, private readonly responses: ResponsesService) {}

  list(user: User) {
    return this.db.select().from(promotions).where(eq(promotions.ownerId, publisher(user)))
      .orderBy(desc(promotions.createdAt));
  }

  private async checkSurvey(ownerId: string, id: string) {
    const [s] = await this.db.select().from(surveys).where(and(
      eq(surveys.id, id), eq(surveys.surveyorId, ownerId), eq(surveys.type, 'standard'), eq(surveys.status, 'published'),
    ));
    if (!s || (s.expiresAt && s.expiresAt <= new Date()) || s.completedCount >= s.targetCount) {
      throw new BadRequestException('只能推廣自己已上架且仍可填答的標準問卷。');
    }
  }

  async create(user: User, input: z.infer<typeof promotionInput>) {
    const ownerId = publisher(user);
    const { kind, ...fields } = input;
    if (input.kind === 'survey') await this.checkSurvey(ownerId, input.surveyId);
    const [row] = await this.db.insert(promotions).values({ ...fields, ownerId }).returning();
    return row;
  }

  async setActive(user: User, id: string, active: boolean) {
    const own = and(eq(promotions.id, id), eq(promotions.ownerId, publisher(user)));
    const [row] = await this.db.select().from(promotions).where(own);
    if (!row) throw new NotFoundException('找不到此廣告');
    if (active && row.surveyId) await this.checkSurvey(user.id, row.surveyId);
    const [updated] = await this.db.update(promotions).set({ active }).where(own).returning();
    return updated;
  }

  async serve(viewerId: string, slot: 'list' | 'complete') {
    // Reuse the task market's audience, expiry, response and target-count filters.
    const choices = await this.db.select({ campaign: promotions }).from(promotions)
      .innerJoin(users, eq(users.id, promotions.ownerId)).where(and(
        eq(promotions.active, true), ne(promotions.ownerId, viewerId),
        eq(users.status, 'active'), isNull(users.deletedAt), inArray(promotions.placement, [slot, 'both']),
      )).orderBy(asc(promotions.deliveries), asc(promotions.createdAt));
    if (!choices.length) return { ad: null };
    const eligible = new Set(choices.some(c => c.campaign.surveyId)
      ? (await this.responses.getAvailableSurveys(viewerId)).map(s => s.id) : []);
    return this.db.transaction(async tx => {
      // Serialize only this viewer's reservations across tabs and both placements.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, viewerId)).for('update');
      const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
      const counts = await tx.select().from(promotionCaps)
        .where(and(eq(promotionCaps.viewerId, viewerId), eq(promotionCaps.day, day)));
      if (counts.reduce((total, c) => total + c.count, 0) >= 3) return { ad: null };
      for (const { campaign } of choices) {
        const { id, brand, headline, copy, url, surveyId, dailyLimit } = campaign;
        if (surveyId && !eligible.has(surveyId)) continue;
        const seen = counts.find(c => c.campaignId === id)?.count ?? 0;
        if (seen >= dailyLimit) continue;
        const [sent] = await tx.update(promotions).set({ deliveries: sql`${promotions.deliveries} + 1` })
          .where(and(eq(promotions.id, id), eq(promotions.active, true))).returning({ id: promotions.id });
        if (!sent) continue;
        await tx.insert(promotionCaps).values({ viewerId, campaignId: id, day, count: seen + 1 })
          .onConflictDoUpdate({ target: [promotionCaps.viewerId, promotionCaps.campaignId], set: { day, count: seen + 1 } });
        return { ad: { id, brand, headline, copy, url, surveyId } };
      }
      return { ad: null };
    });
  }
}

@Controller('promotions')
@UseGuards(JwtAuthGuard)
export class PromotionsController {
  constructor(private readonly service: PromotionsService) {}

  @Get()
  list(@Req() req: { user: User }) {
    return this.service.list(req.user);
  }

  @Post()
  create(@Req() req: { user: User }, @Body(new ZodValidationPipe(promotionInput)) dto: z.infer<typeof promotionInput>) {
    return this.service.create(req.user, dto);
  }

  @Patch(':id')
  update(@Req() req: { user: User }, @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(status)) dto: z.infer<typeof status>) {
    return this.service.setActive(req.user, id, dto.active);
  }

  @Post('serve')
  serve(@Req() req: { user: User }, @Body(new ZodValidationPipe(placement)) dto: z.infer<typeof placement>) {
    return this.service.serve(req.user.id, dto.placement);
  }
}
