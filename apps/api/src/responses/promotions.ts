import { pilotVisible } from './pilot-access';
import { areaSchema, readPosition, type Position } from '../profile/area';
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Injectable,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb, type DbExecutor } from '../db';
import { enterprises, journalEntries, promotions, promotionCaps, promotionEvents, surveyResponses, surveys, transactions, users, wallets } from '../db/schema';
import { CLICK_PRICE, landingPage, publisher, type Publisher } from './enterprises';
import { promotionMetrics } from './promotion-metrics';
import { ResponsesService } from './responses.service';

const base = {
  headline: z.string().trim().min(1).max(60),
  copy: z.string().trim().max(160).default(''),
  placement: z.enum(['list', 'complete', 'both']),
  dailyLimit: z.number().int().min(1).max(3),
  budget: z.number().int().min(CLICK_PRICE).max(1_000_000),
};

export const promotionInput = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('survey'), surveyId: z.string().uuid() }).strict(),
  z.object({ ...base, kind: z.literal('brand'), url: landingPage, targeting: areaSchema.optional() }).strict(),
]);
const placement = z.object({ placement: z.enum(['list', 'complete']) }).strict();
const status = z.object({ active: z.boolean() }).strict();
const interaction = z.object({ kind: z.enum(['view', 'click']) }).strict();
const taipeiDay = (date: Date) => new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');

@Injectable()
export class PromotionsService {
  constructor(@Inject(DB) private readonly db: AppDb, private readonly responses: ResponsesService) {}

  async list(user: Publisher) {
    const ownerId = publisher(user);
    const [campaigns, metrics] = await Promise.all([
      this.db.select().from(promotions).where(eq(promotions.ownerId, ownerId)).orderBy(desc(promotions.createdAt)),
      promotionMetrics(this.db, ownerId),
    ]);
    return campaigns.map(c => ({ ...c, metrics: metrics.get(c.id) ?? {} }));
  }

  async charges(user: Publisher) {
    return this.db.select({ id: transactions.id, note: transactions.note, amount: transactions.amount,
      createdAt: transactions.createdAt }).from(transactions).where(and(
      eq(transactions.userId, publisher(user)), eq(transactions.externalProvider, 'promotion'),
      eq(transactions.status, 'success'),
    )).orderBy(desc(transactions.createdAt)).limit(30);
  }

  private async checkSurvey(ownerId: string, id: string) {
    const [s] = await this.db.select().from(surveys).where(and(
      eq(surveys.id, id), eq(surveys.surveyorId, ownerId), eq(surveys.type, 'standard'), eq(surveys.status, 'published'), pilotVisible(),
    ));
    if (!s || (s.expiresAt && s.expiresAt <= new Date()) || s.completedCount >= s.targetCount) {
      throw new BadRequestException('只能推廣自己已上架且仍可填答的標準問卷。');
    }
  }

  private async approved(db: DbExecutor, ownerId: string) {
    const [company] = await db.select().from(enterprises).where(and(
      eq(enterprises.ownerId, ownerId), eq(enterprises.status, 'approved'))).for('share');
    if (!company) throw new ForbiddenException('請先通過企業認證');
    return company;
  }

  async create(user: Publisher, input: z.infer<typeof promotionInput>) {
    const ownerId = publisher(user);
    if (input.kind === 'survey') await this.checkSurvey(ownerId, input.surveyId);
    return this.db.transaction(async tx => {
      const company = await this.approved(tx, ownerId);
      if (input.kind === 'brand' && host(company.website) !== host(input.url)) {
        throw new BadRequestException('活動網址必須使用認證官網的網域');
      }
      const { kind, ...fields } = input;
      const [row] = await tx.insert(promotions).values({
        ...fields, ownerId, brand: company.name, enterpriseId: company.id, unitPrice: CLICK_PRICE,
      }).returning();
      return row;
    });
  }

  async setActive(user: Publisher, id: string, active: boolean) {
    const own = and(eq(promotions.id, id), eq(promotions.ownerId, publisher(user)));
    const [row] = await this.db.select().from(promotions).where(own);
    if (!row) throw new NotFoundException('找不到此廣告');
    if (active && row.surveyId) await this.checkSurvey(user.id, row.surveyId);
    return this.db.transaction(async tx => {
      if (active) {
        const company = await this.approved(tx, user.id);
        if (row.enterpriseId !== company.id) throw new ForbiddenException('原企業認證已失效');
        const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, user.id));
        if (!wallet || wallet.pointsBalance < row.unitPrice) throw new BadRequestException('可用點數不足');
      }
      const [updated] = await tx.update(promotions).set({ active }).where(and(own, active
        ? sql`${promotions.spent} + ${promotions.unitPrice} <= ${promotions.budget}` : undefined)).returning();
      if (!updated) throw new BadRequestException('廣告預算已用完');
      return updated;
    });
  }

  async serve(viewerId: string, slot: 'list' | 'complete', position?: Position) {
    const choices = await this.db.select({ campaign: promotions }).from(promotions)
      .innerJoin(users, eq(users.id, promotions.ownerId))
      .innerJoin(wallets, eq(wallets.userId, promotions.ownerId))
      .innerJoin(enterprises, eq(enterprises.id, promotions.enterpriseId)).where(and(
        eq(enterprises.status, 'approved'), gte(wallets.pointsBalance, promotions.unitPrice),
        eq(promotions.active, true), ne(promotions.ownerId, viewerId),
        eq(users.status, 'active'), isNull(users.deletedAt), inArray(promotions.placement, [slot, 'both']),
      )).orderBy(asc(promotions.deliveries), asc(promotions.createdAt));
    if (!choices.length) return { ad: null };
    const matches = choices.some(c => c.campaign.targeting)
      ? await this.responses.audienceFilter(viewerId,position) : undefined;
    const eligible = new Set(choices.some(c => c.campaign.surveyId)
      ? (await this.responses.getAvailableSurveys(viewerId,undefined,position)).map(s => s.id) : []);
    return this.db.transaction(async tx => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, viewerId)).for('update');
      const day = taipeiDay(new Date());
      const counts = await tx.select().from(promotionCaps)
        .where(and(eq(promotionCaps.viewerId, viewerId), eq(promotionCaps.day, day)));
      if (counts.reduce((total, c) => total + c.count, 0) >= 3) return { ad: null };
      for (const { campaign } of choices) {
        const { id, brand, headline, copy, url, surveyId, dailyLimit } = campaign;
        if (surveyId && !eligible.has(surveyId)) continue;
        if (campaign.targeting && !matches?.(campaign.targeting)) continue;
        const seen = counts.find(c => c.campaignId === id)?.count ?? 0;
        if (seen >= dailyLimit) continue;
        const [sent] = await tx.update(promotions).set({ deliveries: sql`${promotions.deliveries} + 1` })
          .where(and(eq(promotions.id, id), eq(promotions.active, true),
            sql`${promotions.spent} + ${promotions.unitPrice} <= ${promotions.budget}`)).returning({ id: promotions.id });
        if (!sent) continue;
        await tx.insert(promotionCaps).values({ viewerId, campaignId: id, day, count: seen + 1 })
          .onConflictDoUpdate({ target: [promotionCaps.viewerId, promotionCaps.campaignId], set: { day, count: seen + 1 } });
        const [event] = await tx.insert(promotionEvents).values({ viewerId, campaignId: id, placement: slot }).returning();
        return { ad: { id, brand, headline, copy, url, surveyId, deliveryId: event.id } };
      }
      return { ad: null };
    });
  }

  async record(viewerId: string, id: string, kind: 'view' | 'click') {
    return this.db.transaction(async tx => {
      const [event] = await tx.select().from(promotionEvents).where(and(
        eq(promotionEvents.id, id), eq(promotionEvents.viewerId, viewerId))).for('update');
      if (!event) throw new NotFoundException('找不到廣告紀錄');
      if (event.clickedAt || (event.viewedAt && kind === 'view')) return { recorded: true };
      const [campaign] = await tx.select({ ad: promotions }).from(promotions)
        .innerJoin(enterprises, eq(enterprises.id, promotions.enterpriseId))
        .innerJoin(users, eq(users.id, promotions.ownerId))
        .where(and(eq(promotions.id, event.campaignId), eq(promotions.active, true), ne(promotions.ownerId, viewerId),
          eq(enterprises.status, 'approved'), eq(users.status, 'active'), isNull(users.deletedAt)))
        .for('update', { of: promotions });
      const now = new Date();
      if (!campaign || now.getTime() - event.servedAt.getTime() > 30 * 60_000) return { recorded: false };
      const ad = campaign.ad;
      const day = taipeiDay(now);
      const update: Partial<typeof promotionEvents.$inferInsert> = { viewedAt: event.viewedAt ?? now };
      if (kind === 'click') {
        // The respondent may have finished in another tab since the card was served.
        if (ad.surveyId) {
          const [open] = await tx.select({ id: surveys.id }).from(surveys)
            .leftJoin(surveyResponses, and(eq(surveyResponses.surveyId, surveys.id), eq(surveyResponses.respondentId, viewerId)))
            .where(and(eq(surveys.id, ad.surveyId), eq(surveys.status, 'published'), pilotVisible(),
              lt(surveys.completedCount, surveys.targetCount), or(isNull(surveys.expiresAt), gt(surveys.expiresAt, now)),
              isNull(surveyResponses.id)));
          if (!open) return { recorded: false };
        }
        update.clickedAt = now;
        const [previous] = await tx.select({ id: promotionEvents.id }).from(promotionEvents).where(and(
          eq(promotionEvents.viewerId, viewerId), eq(promotionEvents.campaignId, ad.id), eq(promotionEvents.billedDay, day)));
        if (!previous) {
          const price = ad.unitPrice;
          if (ad.spent + price > ad.budget) return { recorded: false };
          const [paid] = await tx.update(wallets).set({
            pointsBalance: sql`${wallets.pointsBalance} - ${price}`,
            version: sql`${wallets.version} + 1`, updatedAt: now,
          }).where(and(eq(wallets.userId, ad.ownerId), gte(wallets.pointsBalance, price))).returning();
          if (!paid) {
            await tx.update(promotions).set({ active: false }).where(eq(promotions.id, ad.id));
            return { recorded: false };
          }
          const [bill] = await tx.insert(transactions).values({
            userId: ad.ownerId, type: 'points_spend', amount: price, status: 'success', completedAt: now,
            externalProvider: 'promotion', externalRef: event.id,
            note: '廣告點擊 · ' + ad.headline, metadata: { campaignId: ad.id, placement: event.placement },
          }).returning();
          await tx.insert(journalEntries).values([
            { transactionId: bill.id, accountName: 'points_wallet_' + ad.ownerId, debitAmount: price },
            { transactionId: bill.id, accountName: 'points_ad_revenue', creditAmount: price },
          ]);
          update.billedDay = day;
          update.cost = price;
          await tx.update(promotions).set({
            spent: ad.spent + price, active: ad.spent + 2 * price <= ad.budget && paid.pointsBalance >= price,
          }).where(eq(promotions.id, ad.id));
        }
      }
      await tx.update(promotionEvents).set(update).where(eq(promotionEvents.id, id));
      return { recorded: true };
    });
  }
}

@Controller('promotions')
@UseGuards(JwtAuthGuard)
export class PromotionsController {
  constructor(private readonly service: PromotionsService) {}

  @Get()
  list(@Req() req: { user: Publisher }) { return this.service.list(req.user); }

  @Get('charges')
  charges(@Req() req: { user: Publisher }) { return this.service.charges(req.user); }

  @Post()
  create(@Req() req: { user: Publisher }, @Body(new ZodValidationPipe(promotionInput)) dto: z.infer<typeof promotionInput>) {
    return this.service.create(req.user, dto);
  }

  @Patch(':id')
  update(@Req() req: { user: Publisher }, @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(status)) dto: z.infer<typeof status>) {
    return this.service.setActive(req.user, id, dto.active);
  }

  @Post('serve')
  serve(@Req() req: { user: Publisher; get(name:string): string | undefined }, @Body(new ZodValidationPipe(placement)) dto: z.infer<typeof placement>) {
    return this.service.serve(req.user.id, dto.placement, readPosition(req.get('x-qw-position')));
  }

  @Post('deliveries/:id')
  record(@Req() req: { user: Publisher }, @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(interaction)) dto: z.infer<typeof interaction>) {
    return this.service.record(req.user.id, id, dto.kind);
  }
}
