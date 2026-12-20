import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Throttle } from '@nestjs/throttler';
import { sql, eq, and } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { urlencoded, type RequestHandler } from 'express';
import { z } from 'zod';
import { DB, type AppDb } from '../db';
import { transactions, wallets, journalEntries } from '../db/schema';
import { StageGateway } from './stage-gateway';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { publisher, type Publisher } from '../responses/enterprises';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

const deposit = 'ecpay_stage';
const refund = 'ecpay_stage_refund';
const order = z
  .object({ amount: z.number().int().min(100).max(10000), requestId: z.string().uuid() })
  .strict();
type Order = z.infer<typeof order>;
type Context = { user: Publisher };
const unavailable = () =>
  new ServiceUnavailableException('綠界測試站尚未確認結果，請稍後查詢，勿重複付款或退款。');
type Purchase = {
  id: string;
  user_id: string;
  amount: number;
  status: string;
  external_ref: string;
  trade: string | null;
  refund: string | null;
};
@Injectable()
export class StagePayments {
  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly gateway: StageGateway,
  ) {}
  private async check(user: string) {
    if (!this.gateway.ready()) throw new NotFoundException();
    const { rows } = await this.db.execute(
      sql`SELECT 1 FROM promotion_enterprises WHERE owner_id=${user} AND status='approved'`,
    );
    if (!rows.length) throw new ForbiddenException('僅限已認證企業');
  }
  async list(user: string) {
    await this.check(user);
    const { rows } = await this.db
      .execute(sql`SELECT t.external_ref AS ref,t.amount,t.status,t.created_at AS "createdAt",
     t.action_at AS "checkedAt",r.status AS refund
     FROM transactions t LEFT JOIN transactions r ON r.external_provider=${refund} AND r.external_ref=t.external_ref
     WHERE t.user_id=${user} AND t.external_provider=${deposit}
     ORDER BY (coalesce(r.status='processing',false) OR t.status='pending') DESC NULLS LAST,t.created_at DESC LIMIT 30`);
    return rows;
  }
  async start(user: string, { amount, requestId }: Order) {
    await this.check(user);
    const ref =
      'QW' +
      createHash('sha256')
        .update(user + ':' + requestId)
        .digest('hex')
        .slice(0, 18)
        .toUpperCase();
    const form = this.gateway.checkout(ref, amount);
    const inserted = await this.db
      .insert(transactions)
      .values({
        userId: user,
        type: 'deposit',
        amount,
        status: 'pending',
        externalProvider: deposit,
        externalRef: ref,
        note: '綠界測試儲值，等待確認',
      })
      .onConflictDoNothing()
      .returning({ id: transactions.id });
    if (!inserted.length) throw new ConflictException('此筆訂單已建立，請查看訂單紀錄。');
    return form;
  }
  private async lookup(ref: string) {
    const {
      rows: [row],
    } = await this.db
      .execute<Purchase>(sql`SELECT t.id,t.user_id,t.amount,t.status,t.external_ref,t.metadata->>'trade' AS trade,r.status AS refund
    FROM transactions t LEFT JOIN transactions r ON r.external_provider=${refund} AND r.external_ref=t.external_ref
    WHERE t.external_ref=${ref} AND t.external_provider=${deposit} AND t.type='deposit'`);
    return row;
  }
  async sync(user: string, ref: string) {
    await this.check(user);
    const row = await this.lookup(ref);
    if (!row || row.user_id !== user) throw new NotFoundException();
    try {
      await this.reconcile(row);
    } catch {
      throw unavailable();
    }
    return { ok: true };
  }
  private async reconcile(row: Purchase) {
    if (row.status !== 'pending' && row.refund !== 'processing') return;
    const { external_ref: ref, amount } = row;
    const provider = row.refund === 'processing' ? refund : deposit;
    // Reserve a lookup slot across cron, wake, signed notifications and user refresh.
    const claim = await this.db.execute(sql`UPDATE transactions SET action_at=now()
     WHERE external_provider=${provider} AND external_ref=${ref} AND status IN ('pending','processing')
     AND (action_at IS NULL OR action_at<now()-interval '30 seconds') RETURNING id`);
    if (!claim.rows.length) return;
    if (provider === refund) {
      // An interrupted refund is reconciled only by reading the provider, never by replaying a debit.
      if ((await this.gateway.card(ref, amount)) === 'returned') await this.finish(row, true);
      return;
    }
    const receipt = await this.gateway.query(ref, amount);
    if (receipt.state === 'pending') return;
    await this.db.transaction(async (tx) => {
      const ok = receipt.state === 'paid';
      const [t] = await tx
        .update(transactions)
        .set({
          status: ok ? 'success' : 'failed',
          completedAt: new Date(),
          note: ok ? '綠界測試儲值入帳' : '綠界測試付款失敗',
          metadata: ok ? { trade: receipt.trade } : null,
        })
        .where(and(eq(transactions.id, row.id), eq(transactions.status, 'pending')))
        .returning({ id: transactions.id });
      if (!t || !ok) return;
      await tx
        .insert(wallets)
        .values({ userId: row.user_id, cashBalance: amount })
        .onConflictDoUpdate({
          target: wallets.userId,
          set: {
            cashBalance: sql`wallets.cash_balance+${amount}`,
            version: sql`wallets.version+1`,
            updatedAt: new Date(),
          },
        });
      await tx.insert(journalEntries).values([
        { transactionId: t.id, accountName: 'escrow_ecpay', debitAmount: amount },
        { transactionId: t.id, accountName: 'wallet_' + row.user_id, creditAmount: amount },
      ]);
    });
  }
  async requestRefund(user: string, ref: string) {
    await this.check(user);
    const row = await this.lookup(ref);
    if (!row || row.user_id !== user) throw new NotFoundException();
    if (row.status !== 'success' || !row.trade || row.refund)
      throw new ConflictException('此筆訂單無法再退款。');
    const { amount, trade } = row;
    const state = await this.gateway.card(ref, amount).catch(() => {
      throw unavailable();
    });
    if (state === 'returned') throw new ConflictException('綠界顯示已取消或退款，請聯絡管理員核對。');
    await this.db.transaction(async (tx) => {
      const [r] = await tx
        .insert(transactions)
        .values({
          type: 'refund',
          userId: user,
          amount,
          status: 'processing',
          actionAt: new Date(),
          externalProvider: refund,
          externalRef: ref,
          note: '綠界測試退款核對中',
          metadata: { action: state },
        })
        .onConflictDoNothing()
        .returning({ id: transactions.id });
      if (!r) throw new ConflictException('已經申請退款。');
      const locked =
        await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance-${amount}, locked_cash=locked_cash+${amount},
      version=version+1,updated_at=now() WHERE user_id=${user} AND cash_balance>=${amount} RETURNING id`);
      if (!locked.rows.length) throw new BadRequestException('可用問幣不足，無法全額退款。');
      await tx.insert(journalEntries).values([
        { transactionId: r.id, accountName: 'wallet_' + user, debitAmount: amount },
        { transactionId: r.id, accountName: 'stage_refund_hold', creditAmount: amount },
      ]);
    });
    try {
      if (state === 'E' && !(await this.gateway.action(ref, trade, amount, 'E'))) {
        await this.finish(row, false);
        return { ok: false };
      }
      const ok = await this.gateway.action(ref, trade, amount, state === 'E' ? 'N' : state);
      await this.finish(row, ok);
      return { ok };
    } catch {
      throw unavailable();
    }
  }
  private async finish(row: Purchase, ok: boolean) {
    const { amount, user_id: user } = row;
    await this.db.transaction(async (tx) => {
      const [r] = await tx
        .update(transactions)
        .set({
          status: ok ? 'success' : 'failed',
          completedAt: new Date(),
          note: ok ? '綠界測試儲值已退回' : '綠界拒絕測試退款，已解除保留',
        })
        .where(
          and(
            eq(transactions.externalProvider, refund),
            eq(transactions.externalRef, row.external_ref),
            eq(transactions.status, 'processing'),
          ),
        )
        .returning({ id: transactions.id });
      if (!r) return;
      const released =
        await tx.execute(sql`UPDATE wallets SET locked_cash=locked_cash-${amount},cash_balance=cash_balance+${ok ? 0 : amount},
       version=version+1,updated_at=now() WHERE user_id=${user} AND locked_cash>=${amount} RETURNING id`);
      if (!released.rows.length) throw new ConflictException();
      await tx.insert(journalEntries).values([
        { transactionId: r.id, accountName: 'stage_refund_hold', debitAmount: amount },
        { transactionId: r.id, accountName: ok ? 'escrow_ecpay' : 'wallet_' + user, creditAmount: amount },
      ]);
    });
  }
  async notify(body: unknown) {
    const notice = this.gateway.notice(body);
    if (!notice) return false;
    const row = await this.lookup(notice.ref);
    if (!row || row.amount !== notice.amount) return false;
    if (row.status === 'pending') await this.reconcile(row);
    return true;
  }
  webhook(): RequestHandler {
    const parse = urlencoded({ extended: false, limit: '16kb', parameterLimit: 100 });
    return (req, res, next) => {
      if (req.method !== 'POST' || req.path !== '/stage/ecpay/notify') return next();
      if (!this.gateway.ready()) return res.sendStatus(404);
      res.type('text/plain');
      parse(req, res, async (error) => {
        try {
          res.send(!error && (await this.notify(req.body)) ? '1|OK' : '0|Invalid');
        } catch {
          res.status(503).send('0|Retry');
        }
      });
    };
  }
  @Cron('*/10 * * * *')
  async tick() {
    if (!this.gateway.ready()) return;
    const { rows } = await this.db.execute<{ external_ref: string }>(sql`SELECT external_ref FROM transactions
    WHERE ((external_provider=${deposit} AND status='pending' AND created_at>now()-interval '7 days')
       OR (external_provider=${refund} AND status='processing'))
      AND coalesce(action_at,created_at)<now()-interval '10 minutes'
    ORDER BY coalesce(action_at,created_at) LIMIT 5`);
    for (const item of rows)
      try {
        const row = await this.lookup(item.external_ref);
        if (row) await this.reconcile(row);
      } catch {
        /* Keep the original hold for the next provider check. */
      }
  }
}

@Controller('wallet/stage')
@UseGuards(JwtAuthGuard)
export class StageController {
  constructor(private readonly service: StagePayments) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() r: Context) {
    return this.service.list(publisher(r.user));
  }
  @Post('start')
  @Throttle({ medium: { limit: 4, ttl: 60000 } })
  start(@Req() r: Context, @Body(new ZodValidationPipe(order)) dto: Order) {
    return this.service.start(publisher(r.user), dto);
  }
  @Post(':ref/check')
  @Throttle({ medium: { limit: 5, ttl: 60000 } })
  sync(@Req() r: Context, @Param('ref') ref: string) {
    return this.service.sync(publisher(r.user), ref);
  }
  @Post(':ref/refund')
  @Throttle({ medium: { limit: 3, ttl: 60000 } })
  refund(@Req() r: Context, @Param('ref') ref: string) {
    return this.service.requestRefund(publisher(r.user), ref);
  }
}
