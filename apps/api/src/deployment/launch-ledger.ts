import { blocked } from './coin-monitor';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { activeMember, liveSession } from './member-security';

// One grant consumes exactly one open request. The rolling caps span all operators.
export async function grantCoins(
  db: AppDb,
  operator: string,
  sid: string,
  id: string,
  amount: number,
  note: string,
) {
  if (!Number.isInteger(amount) || amount < 1 || amount > 100) return false;
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-member-grants'))`);
    if (
      !(
        await tx.execute(sql`SELECT user_id FROM member_staff JOIN users ON users.id=user_id
 WHERE user_id=${operator} AND scope='owner' AND NOT disabled AND sid=${sid} AND until_at>clock_timestamp()
 AND ${activeMember} AND email_verified AND ${liveSession(sid)} FOR UPDATE OF member_staff`)
      ).rows.length
    )
      return false;
    const row = (
      await tx.execute<{
        user_id: string;
      }>(sql`SELECT user_id FROM member_tickets t JOIN users ON users.id=t.user_id
 WHERE t.id=${id} AND kind='grant' AND resolved IS NULL AND user_id<>${operator}
 AND email_verified AND ${activeMember} AND NOT EXISTS (SELECT 1 FROM member_staff s WHERE s.user_id=t.user_id)
 AND EXISTS (SELECT 1 FROM member_features WHERE name='rewards' AND enabled)
 FOR UPDATE OF t,users`)
    ).rows[0];
    if (!row) return false;
    const user = row.user_id;
    if(await blocked(tx,user)) return false;
    const caps = (
      await tx.execute(sql`SELECT
 coalesce(sum(amount) FILTER(WHERE created_at>now()-interval '24 hours'),0)+${amount}<=1000 AND
 coalesce(sum(amount) FILTER(WHERE user_id=${user}),0)+${amount}<=100 AS ok
 FROM transactions WHERE external_provider='member_grant' AND created_at>now()-interval '168 hours'`)
    ).rows[0];
    if (!caps?.ok) return false;
    if (
      !(
        await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance+${amount},version=version+1,updated_at=now()
 WHERE user_id=${user} RETURNING id`)
      ).rows.length
    )
      return false;
    const txn = (
      await tx.execute<{
        id: string;
      }>(sql`INSERT INTO transactions(user_id,type,amount,status,note,completed_at,external_provider,external_ref,metadata)
 VALUES(${user},'admin_adjustment',${amount},'success','營運核准問幣',now(),'member_grant',${id},'{"direction":"increase"}') RETURNING id`)
    ).rows[0]!;
    await tx.execute(sql`INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 VALUES(${txn.id},'platform_adjustment',${amount},0),(${txn.id},${'wallet_' + user},0,${amount})`);
    await tx.execute(
      sql`UPDATE member_tickets SET resolved=now(),reply=${'核發 ' + amount + ' 問幣 · ' + note} WHERE id=${id}`,
    );
    await tx.execute(sql`INSERT INTO member_audit(actor,action,subject,reason,state)
 VALUES(${operator},'grantCoins',${id},${amount + ' 問幣 · ' + note},'done')`);
    return true;
  });
}
