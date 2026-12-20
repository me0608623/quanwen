import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { journalEntries, surveys, transactions, wallets } from '../db/schema';
import { surveyEscrow } from './reward-eligibility';

type Survey = typeof surveys.$inferSelect;
type Winner = { respondentId: string; responseId: string };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const lotteryTicket = (id: string, response: string) => hash(['qw-ticket-v1', id, response].join('|'));
export const commitment = (id: string, amount: number, slots: number, seed: string) =>
  hash(['qw-pool-v1', id, amount, slots, seed].join('|'));
type Pool = {
  amount: number;
  slots: number;
  seed: string;
  commitment: string;
  paid: number | null;
  refunded: number | null;
  opened_at: Date;
  settled_at: Date | null;
};

export async function poolRecord(db: DbExecutor, id: string) {
  const {
    rows: [p],
  } = await db.execute<Pool>(sql`SELECT * FROM lottery_pools WHERE survey_id=${id}`);
  if (!p) throw new NotFoundException('找不到問幣獎池');
  return p;
}

// Never expose the secret seed through a survey, an editor draft or wallet history.
export function publishedPool(id: string, p: Pool) {
  return {
    surveyId: id,
    amount: p.amount,
    slots: p.slots,
    total: p.amount * p.slots,
    openedAt: p.opened_at,
    settledAt: p.settled_at,
    paid: p.paid,
    refunded: p.refunded,
    commitment: p.commitment,
    seed: p.settled_at ? p.seed : null,
  };
}

export async function reservePool(tx: DbExecutor, s: Survey) {
  const amount = s.lotteryCoinAmount;
  const slots = s.lotteryWinnerCount;
  if (
    !amount ||
    !slots ||
    slots > s.targetCount ||
    s.rewardMode !== 'lottery' ||
    s.rewardPoints ||
    s.type !== 'standard' ||
    s.externalUrl ||
    !['when_full', 'scheduled'].includes(s.lotteryDrawMode ?? '')
  )
    throw new BadRequestException('問幣獎池須使用站內自動開獎，名額不可超過目標份數');
  if (s.lotteryDrawMode === 'scheduled' && (!s.lotteryDrawAt || s.lotteryDrawAt <= new Date()))
    throw new BadRequestException('請選擇發布之後的開獎時間');
  if (s.autoCloseAt || (s.autoCloseAfterN && s.autoCloseAfterN < s.targetCount))
    throw new BadRequestException('託管獎池使用自動開獎時間，請移除提早截止條件');
  const total = amount * slots;
  const seed = randomBytes(32).toString('hex');
  const digest = commitment(s.id, amount, slots, seed);
  const [funded] = await tx
    .update(wallets)
    .set({
      cashBalance: sql`cash_balance - ${total}`,
      lockedCash: sql`locked_cash + ${total}`,
      version: sql`version+1`,
      updatedAt: new Date(),
    })
    .where(and(eq(wallets.userId, s.surveyorId), sql`cash_balance >= ${total}`))
    .returning({ id: wallets.id });
  if (!funded) throw new BadRequestException('問幣不足，獎池需一次預留 ' + total + ' 問幣');
  await tx.execute(sql`INSERT INTO lottery_pools(survey_id,amount,slots,seed,commitment)
    VALUES (${s.id},${amount},${slots},${seed},${digest})`);
  const [lock] = await tx
    .insert(transactions)
    .values({
      userId: s.surveyorId,
      type: 'reward_out',
      amount: total,
      status: 'pending',
      externalProvider: 'pool_lock',
      externalRef: s.id,
      relatedSurveyId: s.id,
      note: '抽獎託管 · ' + slots + ' 名，每名 ' + amount + ' 問幣',
      metadata: { event: 'pool_lock', commitment: digest },
    })
    .returning();
  await tx.insert(journalEntries).values([
    { transactionId: lock.id, accountName: 'wallet_' + s.surveyorId, debitAmount: total },
    { transactionId: lock.id, accountName: 'survey_escrow', creditAmount: total },
  ]);
}

// Executed under the same survey row lock and transaction as the eligibility snapshot.
export async function payPool(tx: DbExecutor, s: Survey, p: Pool, winners: Winner[], now: Date) {
  const ids = [...new Set(winners.map((w) => w.respondentId))].sort();
  const total = p.amount * p.slots;
  const paid = ids.length * p.amount;
  const refunded = total - paid;
  if (
    p.settled_at ||
    p.amount !== s.lotteryCoinAmount ||
    p.slots !== s.lotteryWinnerCount ||
    commitment(s.id, p.amount, p.slots, p.seed) !== p.commitment ||
    ids.length !== winners.length ||
    ids.includes(s.surveyorId) ||
    refunded < 0
  )
    throw new ConflictException('獎池承諾與名單不符，已停止結算');
  if (ids.length)
    await tx
      .insert(wallets)
      .values(ids.map((userId) => ({ userId })))
      .onConflictDoNothing();
  await tx
    .select({ id: wallets.id })
    .from(wallets)
    .where(inArray(wallets.userId, [s.surveyorId, ...ids]))
    .orderBy(wallets.userId)
    .for('update');
  const [released] = await tx
    .update(wallets)
    .set({
      cashBalance: sql`cash_balance+${refunded}`,
      lockedCash: sql`locked_cash-${total}`,
      version: sql`version+1`,
      updatedAt: now,
    })
    .where(
      and(eq(wallets.userId, s.surveyorId), sql`locked_cash>=${total} AND ${surveyEscrow(s.id)}=${total}`),
    )
    .returning({ id: wallets.id });
  const [lock] = await tx
    .update(transactions)
    .set({ status: 'success', completedAt: now })
    .where(
      and(
        eq(transactions.externalProvider, 'pool_lock'),
        eq(transactions.externalRef, s.id),
        eq(transactions.status, 'pending'),
        eq(transactions.amount, total),
        eq(transactions.userId, s.surveyorId),
      ),
    )
    .returning({ id: transactions.id });
  if (!released || !lock) throw new ConflictException('獎池餘額有異，已停止結算');
  if (paid) {
    const credits = await tx
      .insert(transactions)
      .values(
        winners.map((w) => ({
          userId: w.respondentId,
          type: 'reward_in' as const,
          amount: p.amount,
          status: 'success' as const,
          externalProvider: 'pool_prize',
          externalRef: w.responseId,
          relatedSurveyId: s.id,
          relatedResponseId: w.responseId,
          note: '抽獎中獎 · ' + s.title,
          completedAt: now,
        })),
      )
      .returning({ id: transactions.id, userId: transactions.userId });
    await tx
      .update(wallets)
      .set({ cashBalance: sql`cash_balance+${p.amount}`, version: sql`version+1`, updatedAt: now })
      .where(inArray(wallets.userId, ids));
    await tx.insert(journalEntries).values([
      { transactionId: lock.id, accountName: 'survey_escrow', debitAmount: paid },
      { transactionId: lock.id, accountName: 'reward_payable', creditAmount: paid },
      ...credits.flatMap((c) => [
        { transactionId: c.id, accountName: 'reward_payable', debitAmount: p.amount },
        { transactionId: c.id, accountName: 'wallet_' + c.userId, creditAmount: p.amount },
      ]),
    ]);
  }
  if (refunded) {
    const [refund] = await tx
      .insert(transactions)
      .values({
        type: 'refund',
        userId: s.surveyorId,
        amount: refunded,
        status: 'success',
        completedAt: now,
        externalProvider: 'pool_refund',
        externalRef: s.id,
        relatedSurveyId: s.id,
        note: '退還未抽出名額的問幣',
      })
      .returning();
    await tx.insert(journalEntries).values([
      { transactionId: refund.id, accountName: 'survey_escrow', debitAmount: refunded },
      { transactionId: refund.id, accountName: 'wallet_' + s.surveyorId, creditAmount: refunded },
    ]);
  }
  await tx.execute(sql`UPDATE lottery_pools SET paid=${paid},refunded=${refunded},settled_at=${now.toISOString()}::timestamptz
    WHERE survey_id=${s.id}`);
}
