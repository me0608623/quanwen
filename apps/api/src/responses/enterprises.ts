import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject,
  Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { CryptoService } from '../common/crypto.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb } from '../db';
import { enterprises, promotions, wallets } from '../db/schema';

export const CLICK_PRICE = 1;
export type Publisher = Pick<AuthenticatedUser, 'id' | 'role'>;
export function publisher(user: Publisher) {
  if (user.role !== 'surveyor' && user.role !== 'admin') throw new ForbiddenException('請使用發卷帳號管理企業廣告');
  return user.id;
}
function adminOnly(user: Publisher) {
  if (user.role !== 'admin') throw new ForbiddenException('僅限管理員審核');
}

export const landingPage = z.string().trim().max(500).url().refine(value => {
  try {
    const url = new URL(value);
    return /^https:\/\//i.test(value) && !url.username && !url.password &&
      url.hostname.includes('.') && !/[\\\s]/.test(value) && (!url.port || url.port === '443');
  } catch { return false; }
}, '請提供不含帳號密碼的 HTTPS 網址');
export const application = z.object({
  name: z.string().trim().min(2).max(40),
  registration: z.string().trim().regex(/^\d{8}$/).refine(v => v !== '00000000'),
  website: landingPage,
  contact: z.string().trim().email().max(254),
}).strict();
export const decision = z.object({
  status: z.enum(['approved','rejected','revoked']),
  reason: z.string().trim().max(240).default(''),
}).strict().refine(v => v.status === 'approved' || v.reason.length > 0, '請提供原因');

@Injectable()
export class EnterpriseService {
  constructor(@Inject(DB) private readonly db: AppDb, private readonly crypto: CryptoService) {}

  private present(row: typeof enterprises.$inferSelect) {
    const { id, name, website, status, reason, reviewedAt, createdAt } = row;
    return { id, name, website, status, reason, reviewedAt, createdAt,
      contact: this.crypto.decrypt(row.contact), registration: this.crypto.decrypt(row.registration) };
  }

  async account(user: Publisher) {
    const ownerId = publisher(user);
    const [[row], [wallet]] = await Promise.all([
      this.db.select().from(enterprises).where(eq(enterprises.ownerId, ownerId))
        .orderBy(desc(enterprises.createdAt)).limit(1),
      this.db.select({ points: wallets.pointsBalance }).from(wallets).where(eq(wallets.userId, ownerId)),
    ]);
    return { enterprise: row ? this.present(row) : null, balance: wallet?.points ?? 0, unitPrice: CLICK_PRICE };
  }

  async apply(user: Publisher, input: z.infer<typeof application>) {
    const ownerId = publisher(user);
    const [row] = await this.db.insert(enterprises).values({
      ownerId, name: input.name, website: input.website,
      registration: this.crypto.encrypt(input.registration), contact: this.crypto.encrypt(input.contact),
      registrationKey: createHmac('sha256', process.env.PII_ENCRYPTION_KEY ?? 'preview')
        .update('advertiser:' + input.registration).digest('hex'),
    }).onConflictDoNothing().returning();
    if (!row) throw new ConflictException('已有待審或通過的企業認證');
    return this.present(row);
  }

  async queue(user: Publisher) {
    adminOnly(user);
    const rows = await this.db.select().from(enterprises).orderBy(desc(enterprises.createdAt));
    return rows.map(row => ({ ...this.present(row), self: row.ownerId === user.id }));
  }

  async review(user: Publisher, id: string, input: z.infer<typeof decision>, checkedRegistration?: string) {
    adminOnly(user);
    if (input.status !== 'approved' && !input.reason.trim()) throw new BadRequestException('請填寫原因');
    try {
      return await this.db.transaction(async tx => {
        const [row] = await tx.select().from(enterprises).where(eq(enterprises.id, id)).for('update');
        if (!row) throw new NotFoundException('找不到認證申請');
        if (row.ownerId === user.id) throw new ForbiddenException('不可審核自己的申請');
        if (checkedRegistration !== undefined && this.crypto.decrypt(row.registration) !== checkedRegistration)
          throw new ConflictException('登記資料不符，請核對後重試');
        if (row.status !== (input.status === 'revoked' ? 'approved' : 'pending')) {
          throw new ConflictException('認證狀態已變更，請重新整理');
        }
        await tx.update(enterprises).set({
          status: input.status, reason: input.reason || null, reviewerId: user.id, reviewedAt: new Date(),
        }).where(eq(enterprises.id, id));
        if (input.status === 'revoked') {
          await tx.update(promotions).set({ active: false }).where(and(
            eq(promotions.enterpriseId, id), eq(promotions.active, true)));
        }
        return { status: input.status };
      });
    } catch (error) {
      const e = error as { code?: string; cause?: { code?: string } };
      if ((e.cause?.code ?? e.code) === '23505') throw new ConflictException('此統編已有通過認證的帳號');
      throw error;
    }
  }
}

@Controller('promotions/enterprise')
@UseGuards(JwtAuthGuard)
export class EnterpriseController {
  constructor(private readonly service: EnterpriseService) {}

  @Get()
  account(@Req() req: { user: Publisher }) { return this.service.account(req.user); }

  @Post()
  apply(@Req() req: { user: Publisher }, @Body(new ZodValidationPipe(application)) input: z.infer<typeof application>) {
    return this.service.apply(req.user, input);
  }

  @Get('reviews')
  queue(@Req() req: { user: Publisher }) { return this.service.queue(req.user); }

  @Post('reviews/:id')
  review(@Req() req: { user: Publisher }, @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decision)) input: z.infer<typeof decision>) {
    return this.service.review(req.user, id, input);
  }
}
