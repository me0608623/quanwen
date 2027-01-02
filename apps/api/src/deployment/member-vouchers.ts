import { sql } from 'drizzle-orm';
import type { AppDb, DbExecutor } from '../db';
import { rewardEligible } from '../wallet/reward-eligibility';
import { activeMember, liveSession } from './member-security';
import { blocked } from './coin-monitor';
import { canonicalId } from './member-id';
import { stockReady, openLink } from './voucher-stock';

type Stock = { id: string; batch: string; sealed: string };

// Spends consume eligible coins first. Unrelated credits, grants, transfers,
// games and re-locking a budget never replenish them. Clamp to zero after
// each movement by taking the largest suffix sum, including the empty suffix.
async function allowance(db: DbExecutor, uid: string) {
  const row = (
    await db.execute<{ eligible: number; balanced: boolean }>(sql`
 WITH movements AS (
 SELECT j.created_at,j.id,j.credit_amount-j.debit_amount AS actual,
 CASE WHEN t.type='reward_in' AND t.status='success' AND t.amount=j.credit_amount
 AND j.debit_amount=0 AND t.completed_at IS NOT NULL
 AND (SELECT sum(rp.debit_amount) FROM journal_entries rp WHERE rp.transaction_id=t.id AND rp.account_name='reward_payable')=t.amount
 AND EXISTS (
 SELECT 1 FROM survey_responses JOIN surveys ON surveys.id=survey_responses.survey_id
 WHERE survey_responses.id=t.related_response_id AND surveys.id=t.related_survey_id
 AND survey_responses.respondent_id=t.user_id AND surveys.reward_points=t.amount AND ${rewardEligible}
 AND EXISTS (SELECT 1 FROM member_voucher_surveys v JOIN member_voucher_batches b ON v.batch=b.id
 WHERE v.survey_id=surveys.id AND b.released)
 AND NOT EXISTS(SELECT 1 FROM member_holds WHERE survey_id=surveys.id)
 AND EXISTS(SELECT 1 FROM transactions p WHERE p.related_response_id=t.related_response_id
 AND p.related_survey_id=surveys.id AND p.type='reward_out' AND p.status='success'
 AND p.user_id=surveys.surveyor_id AND p.amount>=t.amount
 AND (SELECT sum(op.credit_amount) FROM journal_entries op WHERE op.transaction_id=p.id AND op.account_name='reward_payable')=p.amount
 AND (SELECT sum(op.debit_amount) FROM journal_entries op WHERE op.transaction_id=p.id AND op.account_name IN ('survey_escrow','wallet_'||p.user_id::text))=p.amount))
 THEN j.credit_amount
 WHEN t.external_provider='member_voucher' AND EXISTS (
   SELECT 1 FROM member_voucher_stock WHERE tx_id=t.id AND voided IS NOT NULL
 ) THEN 0 ELSE -j.debit_amount END AS delta
 FROM transactions t JOIN journal_entries j ON j.transaction_id=t.id
 WHERE t.user_id=${uid} AND j.account_name=${'wallet_' + uid}
 ), totals AS (
 SELECT actual,sum(delta) OVER(ORDER BY created_at DESC,delta ASC,id) AS available FROM movements
 )
 SELECT least(w.cash_balance,greatest(0,(SELECT max(available) FROM totals)))::int AS eligible,
 w.cash_balance=coalesce((SELECT sum(actual) FROM totals),0) AS balanced
 FROM wallets w WHERE w.user_id=${uid}`)
  ).rows[0];
  return row?.balanced ? row.eligible : 0;
}

export async function voucherAction(db: AppDb, uid: string, sid: string, body: Record<string, unknown>) {
  const { action, id } = body;
  return db.transaction(async (tx) => {
    const claim = action === 'claimVoucher';
    if (claim) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-member-grants'))`);
    if (
      !(
        await tx.execute(sql`SELECT 1 FROM users WHERE id=${uid} AND ${activeMember}
 AND email_verified AND ${liveSession(sid)} ${claim ? sql`FOR UPDATE` : sql``}`)
      ).rows.length
    )
      return;
    // Reading a delivered voucher does not require new sales to be open.
    if (action === 'openVoucher' && canonicalId(id)) {
      const row = (
        await tx.execute<Stock>(sql`SELECT id,batch,sealed FROM member_voucher_stock
 WHERE user_id=${uid} AND id=${id} AND issued IS NOT NULL AND voided IS NULL`)
      ).rows[0];
      return row ? { url: openLink(row) } : undefined;
    }
    const fields = sql`b.title,b.issuer,b.terms,b.face,b.cost`;
    const history = (
      await tx.execute(sql`SELECT s.id,s.batch,s.issued,s.voided,${fields} FROM member_voucher_stock s
 JOIN member_voucher_batches b ON s.batch=b.id WHERE s.user_id=${uid} ORDER BY s.issued DESC`)
    ).rows;
    const sales = stockReady() && process.env.QW_VOUCHER_SALES === '1';
    if (claim && canonicalId(id) && body.confirm === '確認兌換') {
      const previous = history.find((r) => r.batch === id);
      if (previous?.voided) return;
      if (previous && previous.cost === body.cost) return { id: previous.id };
    }
    const canClaim =
      sales &&
      !(await blocked(tx, uid)) &&
      !!(
        await tx.execute(sql`SELECT 1 FROM member_features
 WHERE name='rewards' AND enabled AND NOT EXISTS(SELECT 1 FROM member_staff WHERE user_id=${uid})
 ${claim ? sql`FOR SHARE` : sql``}`)
      ).rows.length;
    const remaining = sql`EXISTS(SELECT 1 FROM member_voucher_stock s WHERE s.batch=b.id AND s.user_id IS NULL)`;
    if (action === 'vouchers') {
      const offers = canClaim
        ? (
            await tx.execute(sql`SELECT b.id,${fields},
 (SELECT json_agg(surveys.title ORDER BY surveys.title) FROM surveys WHERE surveys.id IN
 (SELECT v.survey_id FROM member_voucher_surveys v JOIN member_voucher_batches x ON x.id=v.batch WHERE x.released)
 AND surveys.status='closed' AND EXISTS (SELECT 1 FROM survey_responses r WHERE r.survey_id=surveys.id AND r.respondent_id=${uid})) AS sources
 FROM member_voucher_batches b WHERE b.enabled AND ${remaining}
 AND NOT EXISTS(SELECT 1 FROM member_voucher_stock s WHERE s.batch=b.id AND s.user_id=${uid})
 ORDER BY b.cost,b.created`)
          ).rows
        : [];
      return { history, offers, available: offers.length ? await allowance(tx, uid) : 0 };
    }
    if (!canClaim || !claim || !canonicalId(id) || body.confirm !== '確認兌換') return;
    const batch = (
      await tx.execute<{ cost: number }>(
        sql`SELECT cost FROM member_voucher_batches WHERE id=${id} AND enabled FOR UPDATE`,
      )
    ).rows[0];
    if (!batch || batch.cost !== body.cost) return;
    const { cost } = batch;
    if (
      !(
        await tx.execute(sql`SELECT 1 FROM wallets WHERE user_id=${uid} AND cash_balance>=${cost} FOR UPDATE`)
      ).rows.length ||
      (await allowance(tx, uid)) < cost
    )
      return;
    const item = (
      await tx.execute<Stock>(sql`SELECT id,batch,sealed FROM member_voucher_stock WHERE batch=${id}
 AND user_id IS NULL ORDER BY id LIMIT 1 FOR UPDATE`)
    ).rows[0];
    if (!item) return;
    openLink(item); // Authenticate before debiting. Never return the link in the purchase response.
    const txn = (
      await tx.execute<{
        id: string;
      }>(sql`INSERT INTO transactions(user_id,type,amount,status,external_provider,external_ref,note,completed_at)
 VALUES(${uid},'coin_spend',${cost},'success','member_voucher',${item.id},'電子禮券兌換',now()) RETURNING id`)
    ).rows[0]!;
    await tx.execute(
      sql`UPDATE wallets SET cash_balance=cash_balance-${cost},version=version+1,updated_at=now() WHERE user_id=${uid}`,
    );
    await tx.execute(sql`INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 VALUES(${txn.id},${'wallet_' + uid},${cost},0),(${txn.id},'voucher_payable',0,${cost})`);
    await tx.execute(
      sql`UPDATE member_voucher_stock SET user_id=${uid},issued=now(),tx_id=${txn.id} WHERE id=${item.id}`,
    );
    return { id: item.id };
  });
}
