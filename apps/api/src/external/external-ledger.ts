import { BadRequestException, ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { transactions, journalEntries, type DbExecutor } from '../db';

export type Budget = {
  id: string;
  owner_id: string;
  amount: number;
  slots: number;
  title: string;
};
export type Payee = { id: string; member: string };

export async function reserve(tx: DbExecutor, c: Budget) {
  const total = c.amount * c.slots;
  const updated = await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance-${total},
      locked_cash=locked_cash+${total}, version=version+1, updated_at=now()
      WHERE user_id=${c.owner_id} AND cash_balance>=${total} RETURNING id`);
  if (!updated.rows.length) throw new BadRequestException('可用問幣不足，需預留 ' + total + ' 問幣');
  const [hold] = await tx
    .insert(transactions)
    .values({
      type: 'reward_out',
      status: 'pending',
      userId: c.owner_id,
      amount: total,
      externalProvider: 'external_lock',
      externalRef: c.id,
      note: '外部問卷預留 · ' + c.title,
    })
    .returning();
  await tx.insert(journalEntries).values([
    { transactionId: hold.id, accountName: 'wallet_' + c.owner_id, debitAmount: total },
    { transactionId: hold.id, accountName: 'survey_escrow', creditAmount: total },
  ]);
}

// Caller holds the campaign lock. Only spend this campaign's escrow, never
// another campaign's balance, even when the owner has several open surveys.
export async function release(tx: DbExecutor, c: Budget, recipients: Payee[], closing: boolean) {
  const [hold] = (
    await tx.execute<{ id: string; balance: number }>(sql`
    SELECT t.id, sum(j.credit_amount-j.debit_amount)::int AS balance FROM transactions t
    JOIN journal_entries j ON j.transaction_id=t.id AND j.account_name='survey_escrow'
    WHERE t.user_id=${c.owner_id} AND t.external_provider='external_lock' AND t.external_ref=${c.id}
    AND t.status='pending' AND t.amount=${c.amount * c.slots} GROUP BY t.id`)
  ).rows;
  const paid = recipients.length * c.amount;
  if (!hold || hold.balance < paid) throw new ConflictException('活動預留餘額異常，已停止發放');
  const refund = closing ? hold.balance - paid : 0;
  const total = paid + refund;
  if (total) {
    const members = recipients.map((r) => r.member).sort();
    if (members.length)
      await tx.execute(sql`INSERT INTO wallets(user_id)
      VALUES ${sql.join(
        members.map((m) => sql`(${m}::uuid)`),
        sql`,`,
      )} ON CONFLICT(user_id) DO NOTHING`);
    await tx.execute(sql`SELECT user_id FROM wallets WHERE user_id IN
      (${sql.join(
        [...members, c.owner_id].map((m) => sql`${m}::uuid`),
        sql`,`,
      )}) ORDER BY user_id FOR UPDATE`);
    const owner = await tx.execute(sql`UPDATE wallets SET locked_cash=locked_cash-${total},
      cash_balance=cash_balance+${refund},version=version+1,updated_at=now()
      WHERE user_id=${c.owner_id} AND locked_cash>=${total} RETURNING id`);
    if (!owner.rows.length) throw new ConflictException('預留問幣不足，已停止結算');
    if (paid) {
      const credits = await tx
        .insert(transactions)
        .values(
          recipients.map((r) => ({
            type: 'reward_in' as const,
            status: 'success' as const,
            userId: r.member,
            amount: c.amount,
            completedAt: new Date(),
            externalProvider: 'external_prize',
            externalRef: r.id,
            metadata: { campaign: c.id },
            note: '外部問卷獎勵 · ' + c.title,
          })),
        )
        .returning();
      await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance+${c.amount},
        version=version+1,updated_at=now() WHERE user_id IN
        (${sql.join(
          members.map((m) => sql`${m}::uuid`),
          sql`,`,
        )})`);
      await tx.insert(journalEntries).values([
        { transactionId: hold.id, accountName: 'survey_escrow', debitAmount: paid },
        { transactionId: hold.id, accountName: 'reward_payable', creditAmount: paid },
        ...credits.flatMap((t) => [
          { transactionId: t.id, accountName: 'reward_payable', debitAmount: c.amount },
          { transactionId: t.id, accountName: 'wallet_' + t.userId, creditAmount: c.amount },
        ]),
      ]);
      await tx.execute(sql`UPDATE external_tickets SET paid_at=now() WHERE campaign=${c.id}
        AND id IN (${sql.join(
          recipients.map((r) => sql`${r.id}::uuid`),
          sql`,`,
        )})`);
    }
    if (refund) {
      const [back] = await tx
        .insert(transactions)
        .values({
          type: 'refund',
          status: 'success',
          userId: c.owner_id,
          completedAt: new Date(),
          amount: refund,
          externalProvider: 'external_refund',
          externalRef: c.id,
          note: '外部問卷退回未用問幣 · ' + c.title,
        })
        .returning();
      await tx.insert(journalEntries).values([
        { transactionId: back.id, accountName: 'survey_escrow', debitAmount: refund },
        { transactionId: back.id, accountName: 'wallet_' + c.owner_id, creditAmount: refund },
      ]);
    }
  }
  if (closing)
    await tx.execute(sql`UPDATE transactions SET status='success',completed_at=now() WHERE id=${hold.id}`);
  return refund;
}
