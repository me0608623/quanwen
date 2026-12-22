import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { rank, type Campaign } from './campaigns';

type Entry = {
  external_provider: string;
  external_ref: string;
  user_id: string;
  status: string;
  type: string;
  amount: number;
  wallet: number;
  escrow: number;
  payable: number;
  net: number;
  completed_at: Date | null;
};
type Ticket = { id: string; member: string; verified_at: Date | null; paid_at: Date | null };
export async function reconcile(tx: DbExecutor, c: Campaign) {
  const tickets = (
    await tx.execute<Ticket>(
      sql`SELECT id,member,verified_at,paid_at FROM external_tickets WHERE campaign=${c.id}`,
    )
  ).rows;
  const entries = (
    await tx.execute<Entry>(sql`SELECT t.id,t.user_id,t.external_provider,t.external_ref,t.type,t.amount,t.status,t.completed_at,
    coalesce(sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name='wallet_'||t.user_id::text),0)::int AS wallet,
    coalesce(sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name='survey_escrow'),0)::int AS escrow,
    coalesce(sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name='reward_payable'),0)::int AS payable,
    coalesce(sum(j.credit_amount-j.debit_amount),0)::int AS net
   FROM transactions t LEFT JOIN journal_entries j ON j.transaction_id=t.id
   WHERE (t.external_provider IN ('external_lock','external_refund') AND t.external_ref=${c.id})
    OR (t.external_provider='external_prize' AND (t.metadata->>'campaign'=${c.id}
    OR t.external_ref IN(SELECT id::text FROM external_tickets WHERE campaign=${c.id})))
   GROUP BY t.id`)
  ).rows;
  const all = tickets.filter((t) => t.verified_at);
  const due =
    c.mode === 'fixed'
      ? all
      : !c.settled_at
        ? []
        : all
            .sort((a, b) => rank(c.id, c.seed, a.id).localeCompare(rank(c.id, c.seed, b.id)))
            .slice(0, c.slots);
  const awards = entries.filter((e) => e.external_provider === 'external_prize');
  const holds = entries.filter((e) => e.external_provider === 'external_lock');
  const returns = entries.filter((e) => e.external_provider === 'external_refund');
  const budget = c.amount * c.slots,
    expected = c.amount * due.length,
    refund = c.settled_at ? budget - expected : 0;
  const problems: string[] = [];
  const hold = holds[0];
  if (
    holds.length !== 1 ||
    hold.amount !== budget ||
    hold.user_id !== c.owner_id ||
    hold.type !== 'reward_out' ||
    hold.status !== (c.settled_at ? 'success' : 'pending') ||
    hold.wallet !== -budget ||
    hold.payable !== expected ||
    hold.escrow !== budget - expected
  )
    problems.push('預留帳款不一致');
  if (entries.some((t) => t.net !== 0)) problems.push('借貸不平衡');
  if (
    (c.refunded ?? 0) !== refund ||
    returns.length !== (refund ? 1 : 0) ||
    returns.some(
      (t) =>
        t.status !== 'success' ||
        t.type !== 'refund' ||
        t.user_id !== c.owner_id ||
        t.amount !== refund ||
        t.wallet !== refund ||
        t.escrow !== -refund,
    )
  )
    problems.push('退款紀錄不符');
  const missing: Entry[] = [];
  const byId = new Map(awards.map((a) => [a.external_ref, a]));
  if (awards.length !== due.length || tickets.some((t) => t.paid_at && !due.some((d) => t.id === d.id)))
    problems.push('入帳筆數不符');
  for (const t of due) {
    const a = byId.get(t.id);
    if (
      !a ||
      a.type !== 'reward_in' ||
      a.status !== 'success' ||
      a.amount !== c.amount ||
      a.wallet !== c.amount ||
      a.payable !== -c.amount ||
      a.user_id !== t.member ||
      !a.completed_at
    ) {
      problems.push('獎勵與帳本不符');
      break;
    }
    if (!t.paid_at) missing.push(a);
  }
  // A receipt flag may be restored only from balanced, already posted journals. Never mint a second award.
  if (!problems.length && missing.length)
    await tx.execute(sql`UPDATE external_tickets t SET paid_at=p.completed_at
   FROM transactions p WHERE t.campaign=${c.id} AND p.external_provider='external_prize' AND p.external_ref=t.id::text
    AND t.verified_at IS NOT NULL AND t.paid_at IS NULL AND p.status='success'`);
  const result = {
    ok: !problems.length,
    problems,
    verified: all.length,
    prizes: awards.length,
    amount: awards.reduce((a, t) => a + t.amount, 0),
    budget,
    refund,
    remaining: budget - expected - refund,
    restored: problems.length ? 0 : missing.length,
  };
  await tx.execute(
    sql`UPDATE external_campaigns SET audit_result=${JSON.stringify(result)}::jsonb,audited_at=now() WHERE id=${c.id}`,
  );
  return result;
}
