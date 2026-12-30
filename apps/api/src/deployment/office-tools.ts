import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { eligible, activeMember, liveSession } from './member-security';
import { blocked } from './coin-monitor';

export async function deskReport(db: AppDb) {
  // Aggregate separately so joining tickets to responses cannot multiply amounts.
  return (
    await db.execute(sql`WITH dates AS (
 SELECT (now() AT TIME ZONE 'Asia/Taipei')::date-i AS d FROM generate_series(0,6) AS i),
 span AS (SELECT d,d::timestamp AT TIME ZONE 'Asia/Taipei' AS start_at,(d+1)::timestamp AT TIME ZONE 'Asia/Taipei' AS end_at FROM dates)
 SELECT to_char(d,'MM/DD') AS label,
 (SELECT count(*)::int FROM users WHERE ${eligible} AND created_at>=start_at AND created_at<end_at) AS joined,
 (SELECT count(*)::int FROM surveys WHERE published_at>=start_at AND published_at<end_at) AS launched,
 (SELECT count(*)::int FROM survey_responses WHERE status<>'in_progress' AND submitted_at>=start_at AND submitted_at<end_at) AS received,
 (SELECT count(*)::int FROM member_tickets WHERE resolved>=start_at AND resolved<end_at) AS handled,
 (SELECT coalesce(sum(CASE WHEN external_provider='member_recall' THEN -amount ELSE amount END),0)::float8 FROM transactions
 WHERE status='success' AND external_provider IN ('member_grant','member_recall') AND created_at>=start_at AND created_at<end_at) AS issued
 FROM span ORDER BY d DESC`)
  ).rows;
}

export async function findMember(db: AppDb, actor: string, term: string) {
  // Exact lookup only. Do not return or audit the email, names, sessions, survey answers or raw fingerprints.
  const result = (
    await db.execute<{
      id: string;
      status: string;
      verified: boolean;
    }>(sql`SELECT id,status,email_verified AS verified
 FROM users WHERE ${eligible} AND (email=${term} OR id::text=${term}) AND id<>${actor}
 AND NOT EXISTS(SELECT FROM member_staff WHERE user_id=users.id) LIMIT 1`)
  ).rows[0];
  await db.execute(sql`INSERT INTO member_audit(actor,action,subject,reason,state)
 VALUES(${actor},'lookup',${result?.id ?? '—'},'會員資料查詢','done')`);
  if (!result) return null;
  const history = (
    await db.execute(
      sql`SELECT kind,created FROM member_cases WHERE user_id=${result.id} ORDER BY created DESC LIMIT 10`,
    )
  ).rows;
  const grants = (
    await db.execute(sql`SELECT t.id,t.created_at AS created,t.amount,
 EXISTS(SELECT FROM transactions r WHERE r.external_provider='member_recall' AND r.external_ref=t.id::text) AS recalled
 FROM transactions t WHERE t.user_id=${result.id} AND external_provider='member_grant' AND status='success'
 ORDER BY created_at DESC LIMIT 5`)
  ).rows;
  return { ...result, history, grants };
}

// A full reversal is allowed only for a fresh, untouched operating grant.
// Leave original transactions, limits, prior rewards and all locked balances intact.
export async function recall(
  db: AppDb,
  actor: string,
  sid: string,
  id: string,
  expected: unknown,
  note: string,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-member-grants'))`);
    if (
      !(
        await tx.execute(sql`SELECT user_id FROM member_staff JOIN users ON users.id=user_id
 WHERE user_id=${actor} AND scope='owner' AND NOT disabled AND sid=${sid} AND until_at>clock_timestamp()
 AND ${activeMember} AND email_verified AND ${liveSession(sid)} FOR UPDATE OF member_staff`)
      ).rows.length
    )
      return false;
    const t = (
      await tx.execute<{
        uid: string;
        amount: number;
      }>(sql`SELECT t.user_id AS uid,t.amount FROM transactions t
 JOIN wallets w ON w.user_id=t.user_id JOIN users ON users.id=t.user_id
 WHERE t.id=${id} AND t.external_provider='member_grant' AND t.type='admin_adjustment' AND t.status='success'
 AND t.amount BETWEEN 1 AND 100 AND t.user_id<>${actor} AND t.user_id IN(SELECT id FROM users WHERE ${eligible})
 AND NOT EXISTS(SELECT FROM member_staff WHERE user_id=t.user_id)
 AND t.created_at>clock_timestamp()-interval '24 hours' AND w.cash_balance>=t.amount
 AND NOT EXISTS(SELECT FROM transactions r WHERE r.external_provider='member_recall' AND r.external_ref=t.id::text)
 FOR UPDATE OF w,t`)
    ).rows[0];
    if (!t || t.amount !== expected || (await blocked(tx, t.uid))) return false;
    const wallet = 'wallet_' + t.uid;
    // Read a fresh snapshot after obtaining the wallet lock, including concurrent debits.
    const changed =
      await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance-${t.amount},version=version+1,updated_at=now()
 WHERE user_id=${t.uid} AND cash_balance>=${t.amount}
 AND NOT EXISTS(SELECT FROM journal_entries j JOIN transactions x ON x.id=j.transaction_id
 WHERE j.account_name=${wallet} AND j.debit_amount>0 AND x.created_at>=(SELECT created_at FROM transactions WHERE id=${id}))
 AND (SELECT count(*) FROM journal_entries WHERE transaction_id=${id})=2
 AND EXISTS(SELECT FROM journal_entries WHERE transaction_id=${id} AND account_name=${wallet} AND credit_amount=${t.amount} AND debit_amount=0)
 AND EXISTS(SELECT FROM journal_entries WHERE transaction_id=${id} AND account_name='platform_adjustment' AND debit_amount=${t.amount} AND credit_amount=0)
 RETURNING id`);
    if (!changed.rows.length) return false;
    const entry = (
      await tx.execute<{
        id: string;
      }>(sql`INSERT INTO transactions(user_id,type,amount,status,note,completed_at,external_provider,external_ref,metadata)
 VALUES(${t.uid},'admin_adjustment',${t.amount},'success','撤回未使用核發',now(),'member_recall',${id},'{"direction":"decrease"}') RETURNING id`)
    ).rows[0]!;
    await tx.execute(sql`INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 VALUES(${entry.id},${wallet},${t.amount},0),(${entry.id},'platform_adjustment',0,${t.amount})`);
    await tx.execute(sql`INSERT INTO member_audit(actor,action,subject,reason,state)
 VALUES(${actor},'recall',${id},${t.amount + ' 問幣 · ' + note},'done')`);
    return true;
  });
}
