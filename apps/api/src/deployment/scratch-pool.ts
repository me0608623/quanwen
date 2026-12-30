import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppDb, DbExecutor } from '../db';
import type { surveys } from '../db/schema';
import { acceptedResponse, guestResponse } from '../wallet/reward-eligibility';
import { cardsOf, cost, extras, makeDeck, type Prize } from './scratch-deck';
import { blocked } from './coin-monitor';
import { featureFlags } from './member-offers';
import { memberMode } from './member-mode';

type Direction = 'card_buy' | 'card_win' | 'card_return';
async function transfer(
  tx: DbExecutor,
  uid: string,
  id: string,
  kind: Direction,
  amount: number,
  response?: string,
  tier?: number,
) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ConflictException('獎池金額異常');
  const buy = kind === 'card_buy',
    delta = buy ? -amount : amount;
  const row =
    await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance+${delta},version=version+1,updated_at=now()
 WHERE user_id=${uid} AND cash_balance+${delta}>=0 RETURNING id`);
  if (!row.rows.length) throw new BadRequestException('刮刮卡預算不足或錢包不存在');
  const wallet = 'wallet_' + uid;
  await tx.execute(sql`WITH t AS (
 INSERT INTO transactions(user_id,related_survey_id,type,amount,status,external_provider,external_ref,metadata,note,completed_at)
 VALUES(${uid},${id},${buy ? 'coin_spend' : 'admin_adjustment'},${amount},'success',${kind},${response ?? id},
 ${JSON.stringify({ tier })}::jsonb,${buy ? '刮刮卡獎池' : response ? '刮刮卡獎勵' : '刮刮卡退回'},now()) RETURNING id,amount)
 INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 SELECT id,${buy ? wallet : 'card_pool'}::text,amount,0 FROM t UNION ALL SELECT id,${buy ? 'card_pool' : wallet}::text,0,amount FROM t`);
}

export async function fundCards(tx: DbExecutor, s: typeof surveys.$inferSelect) {
  const cards = cardsOf(s.theme),
    total = cost(cards);
  if (!total) return;
  if (
    !memberMode() ||
    s.type !== 'standard' ||
    s.externalUrl ||
    s.rewardMode !== 'fixed' ||
    s.deadlineTier === 'critical'
  )
    throw new BadRequestException('刮刮卡限站內一般問卷使用');
  if (cards.reduce((a, b) => a + b, 0) > Math.min(s.targetCount, s.autoCloseAfterN ?? s.targetCount))
    throw new BadRequestException('刮刮卡張數不可超過收件上限');
  if ((await blocked(tx, s.surveyorId, true)) || !(await featureFlags(tx, true)).rewards)
    throw new ForbiddenException('暫停新增獎勵');
  const deck = makeDeck(cards, Math.min(s.targetCount, s.autoCloseAfterN ?? s.targetCount));
  await transfer(tx, s.surveyorId, s.id, 'card_buy', total);
  await tx.execute(
    sql`INSERT INTO scratch_pools(survey_id,deck,balance) VALUES(${s.id},${JSON.stringify(deck)}::jsonb,${total})`,
  );
}

type Seat = { uid: string; response: string; ordinal: number };
export async function settleCards(db: AppDb, id: string) {
  if (!memberMode()) return;
  await db.transaction(async (tx) => {
    const pool = (
      await tx.execute<{
        owner: string;
        status: string;
        deck: Prize[];
        balance: number;
        entered: number;
      }>(sql`
 SELECT s.surveyor_id AS owner,s.status,p.deck,p.balance,p.entered FROM scratch_pools p JOIN surveys s ON s.id=p.survey_id
 WHERE s.id=${id} AND NOT p.finished AND s.status IN ('closed','published') FOR UPDATE OF s,p`)
    ).rows[0];
    if (!pool) return;
    const deck = pool.deck;
    let balance = pool.balance,
      entered = pool.entered;
    if (deck.filter((c) => c.slot > entered).reduce((n, p) => n + p.amount, 0) !== balance)
      throw new ConflictException('獎池待核對');
    const rows = (
      await tx.execute<{ uid: string; response: string }>(sql`SELECT respondent_id AS uid,id AS response
 FROM survey_responses WHERE survey_id=${id} AND respondent_id<>${pool.owner} AND ${acceptedResponse} AND NOT ${guestResponse}
 AND NOT EXISTS(SELECT 1 FROM scratch_seats a WHERE a.survey_id=${id} AND a.uid=survey_responses.respondent_id)
 ORDER BY submitted_at,id LIMIT 200`)
    ).rows;
    const pay = async (p: Prize, seat: Seat) => {
      await transfer(tx, seat.uid, id, 'card_win', p.amount, seat.response, p.tier);
      await tx.execute(sql`UPDATE scratch_seats SET won=true WHERE survey_id=${id} AND uid=${seat.uid}`);
      balance -= p.amount;
    };
    for (const r of rows) {
      const seat = (
        await tx.execute<Seat>(sql`INSERT INTO scratch_seats(survey_id,uid,response,ordinal)
 VALUES(${id},${r.uid},${r.response},${entered + 1}) ON CONFLICT(survey_id,uid) DO NOTHING RETURNING uid,response,ordinal`)
      ).rows[0];
      if (!seat) continue;
      entered++;
      const prize = deck.find((c) => c.slot === entered);
      if (prize) await pay(prize, seat);
    }
    // A closed form may still have outstanding audits. Wait until these have settled.
    if (
      balance &&
      pool.status === 'closed' &&
      rows.length < 200 &&
      !(
        await tx.execute(sql`SELECT 1 FROM survey_responses
 WHERE survey_id=${id} AND (status='pending_review' OR (status='submitted' AND NOT coalesce(${acceptedResponse},false))) LIMIT 1`)
      ).rows.length
    ) {
      const rest = deck.filter((c) => c.slot > entered);
      const losers = (
        await tx.execute<Seat>(
          sql`SELECT uid,response,ordinal FROM scratch_seats WHERE survey_id=${id} AND NOT won`,
        )
      ).rows;
      const winners = extras(losers, rest.length);
      for (const [i, w] of winners.entries()) await pay(rest[i], w);
      if (balance > 0) {
        await transfer(tx, pool.owner, id, 'card_return', balance);
        balance = 0;
      }
    }
    await tx.execute(
      sql`UPDATE scratch_pools SET balance=${balance},entered=${entered},finished=${balance === 0},checked=now() WHERE survey_id=${id}`,
    );
  });
}
export async function sweepCards(db: AppDb, onError: () => void) {
  if (!memberMode()) return;
  const pools = await db.execute<{
    survey_id: string;
  }>(sql`SELECT survey_id FROM scratch_pools p JOIN surveys s ON s.id=p.survey_id
 WHERE NOT finished AND s.status IN ('published','closed') ORDER BY checked LIMIT 30`);
  for (const row of pools.rows)
    try {
      await settleCards(db, row.survey_id);
    } catch {
      onError();
      await db.execute(sql`UPDATE scratch_pools SET checked=now() WHERE survey_id=${row.survey_id}`);
    }
}
