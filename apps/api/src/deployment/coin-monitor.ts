import { sql } from 'drizzle-orm';
import type { AppDb, DbExecutor } from '../db';
import { eligible } from './member-security';
import { grantBalanced, riskSignals } from './coin-risk';

export async function blocked(db: DbExecutor, user: string, lock = false) {
  if (lock) await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-member-grants'))`);
  return !!(
    await db.execute(
      sql`SELECT 1 FROM member_alerts WHERE user_id=${user} AND kind IN ('journal','balance') AND resolved IS NULL LIMIT 1`,
    )
  ).rows.length;
}

// Keep individual device identifiers inside the aggregate. No profile penalty for a signal.
async function signals(db: DbExecutor) {
  const flags = new Map<string, { user: string; kind: string; magnitude: number }>();
  function flag(user: string, kind: string, magnitude = 1) {
    flags.set(user + kind, { user, kind, magnitude });
  }
  const grants = (
    await db.execute<{
      user_id: string;
      amount: number;
      credit: number;
      debit: number;
      entries: number;
    }>(sql`
 SELECT t.user_id,t.amount,count(j.id)::int AS entries,
 coalesce(sum(CASE WHEN t.external_provider='member_recall' AND j.credit_amount=0 THEN j.debit_amount
 WHEN t.external_provider='member_grant' AND j.debit_amount=0 THEN j.credit_amount ELSE 0 END)
 FILTER (WHERE j.account_name='wallet_'||t.user_id::text),0)::float8 AS credit,
 coalesce(sum(CASE WHEN t.external_provider='member_recall' AND j.debit_amount=0 THEN -j.credit_amount
 WHEN t.external_provider='member_grant' AND j.credit_amount=0 THEN -j.debit_amount ELSE 0 END)
 FILTER (WHERE j.account_name='platform_adjustment'),0)::float8 AS debit
 FROM transactions t LEFT JOIN journal_entries j ON j.transaction_id=t.id
 WHERE t.external_provider IN ('member_grant','member_recall') GROUP BY t.id,t.user_id,t.amount`)
  ).rows;
  for (const g of grants)
    if (!grantBalanced(g.amount, g.credit, g.debit, g.entries)) flag(g.user_id, 'journal');
  const diff = (
    await db.execute<{ user_id: string }>(sql`
 WITH journal AS (SELECT t.user_id,
 sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name='wallet_'||t.user_id::text) AS cash,
 sum(j.credit_amount-j.debit_amount) FILTER(WHERE j.account_name IN ('survey_escrow','stage_refund_hold')) AS locked
 FROM transactions t JOIN journal_entries j ON j.transaction_id=t.id GROUP BY t.user_id)
 SELECT users.id AS user_id FROM users LEFT JOIN wallets w ON w.user_id=users.id LEFT JOIN journal j ON j.user_id=users.id
 WHERE ${eligible} AND (w.id IS NULL OR w.cash_balance<0 OR w.locked_cash<0 OR
 w.cash_balance<>coalesce(j.cash,0) OR w.locked_cash<>coalesce(j.locked,0))`)
  ).rows;
  for (const row of diff) flag(row.user_id, 'balance');
  const rows = (
    await db.execute<{
      uid: string;
      devices: number;
      pairs: number;
      earned: number;
    }>(sql`
 WITH devices AS (SELECT DISTINCT fingerprint_id AS device,respondent_id AS uid FROM survey_responses
 WHERE submitted_at>now()-interval '7 days' AND fingerprint_id IS NOT NULL AND fingerprint_id<>'' AND respondent_id IS NOT NULL),
 shared AS (SELECT uid,max(n)::int AS devices FROM devices JOIN
 (SELECT device,count(*) n FROM devices GROUP BY device HAVING count(*)>=3) d USING(device) GROUP BY uid),
 paid AS (SELECT s.surveyor_id AS issuer,t.user_id AS recipient,count(*)::int AS n,
 sum(t.amount) FILTER(WHERE t.completed_at>now()-interval '24 hours') AS earned FROM transactions t
 JOIN surveys s ON s.id=t.related_survey_id WHERE t.type='reward_in' AND t.status='success'
 AND t.completed_at>now()-interval '7 days' AND t.user_id<>s.surveyor_id GROUP BY s.surveyor_id,t.user_id),
 flow AS (SELECT p.recipient AS uid, max(least(p.n,coalesce(q.n,0))) AS pairs,sum(p.earned) AS earned FROM paid p
 LEFT JOIN paid q ON p.issuer=q.recipient AND p.recipient=q.issuer GROUP BY p.recipient)
 SELECT uid,coalesce(devices,0) AS devices,coalesce(pairs,0) AS pairs,coalesce(earned,0)::float8 AS earned
 FROM shared FULL JOIN flow USING(uid) WHERE uid IN(SELECT id FROM users WHERE ${eligible})`)
  ).rows;
  for (const r of rows) {
    for (const kind of riskSignals({
      deviceAccounts: r.devices,
      outbound: r.pairs,
      inbound: r.pairs,
      dailyEarned: r.earned,
    })) {
      flag(
        r.uid,
        kind,
        kind === 'shared' ? r.devices : kind === 'reciprocal' ? r.pairs : Math.min(r.earned, 2147483647),
      );
    }
  }
  return flags;
}
export async function reconcile(db: AppDb, manual?: { id: string; actor: string } | true) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-member-grants'))`);
    const day = sql`(now() AT TIME ZONE 'Asia/Taipei')::date`;
    if (!manual && (await tx.execute(sql`SELECT day FROM member_checks WHERE day=${day}`)).rows.length)
      return true;
    const rows = await signals(tx);
    if (rows.size)
      await tx.execute(sql`INSERT INTO member_alerts(user_id,kind,magnitude)
 SELECT u."user",u.kind,u.magnitude FROM jsonb_to_recordset(${JSON.stringify([...rows.values()])}::jsonb) AS u("user" uuid,kind text,magnitude int)
 ON CONFLICT (user_id,kind) WHERE resolved IS NULL DO UPDATE SET seen=now(),magnitude=excluded.magnitude`);
    await tx.execute(sql`INSERT INTO member_checks(day,signals) VALUES(${day},${rows.size})
 ON CONFLICT(day) DO UPDATE SET checked=now(),signals=excluded.signals`);
    if (!manual || manual === true) return true;
    // A live discrepancy must be repaired independently. Closing never edits money.
    return !!(
      await tx.execute(sql`UPDATE member_alerts SET resolved=now() WHERE id=${manual.id}
 AND user_id<>${manual.actor} AND resolved IS NULL AND (kind NOT IN ('journal','balance') OR seen<now()) RETURNING id`)
    ).rows.length;
  });
}
export function startChecks(db: AppDb) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await reconcile(db);
    } catch {
      console.error('Member reconciliation failed; will retry');
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 10000).unref();
  setInterval(tick, 1800000).unref();
}
