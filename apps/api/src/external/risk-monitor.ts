import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { limits } from './guards';

const today = sql`(now() AT TIME ZONE 'Asia/Taipei')::date`;
export const dueAt = sql`(t.review_at+CASE WHEN t.review_state='appealed' THEN interval '12 hours' ELSE interval '24 hours' END)`;

// Entry dates, not settlement dates. A lock may post days before a campaign closes.
// Escrow releases post through reward_payable. Individual transactions have opposite
// movements on that account. Their combined closing balance must be zero.
// Compare old checkpoints using their original formula, never rewrite journal entries or a close.
function dayBooks(start: ReturnType<typeof sql>) {
  return sql`
   span AS (SELECT ${start} AS first, ${today} AS stop),
   dates AS (SELECT first+i AS day FROM span,generate_series(0,stop-first-1) AS i),
   journal AS (
     SELECT (j.created_at AT TIME ZONE 'Asia/Taipei')::date AS day,j.transaction_id,
       sum(debit_amount) debit, sum(credit_amount) credit,
       sum(CASE WHEN left(account_name,7)='wallet_' OR account_name IN ('survey_escrow','stage_refund_hold')
              THEN credit_amount-debit_amount ELSE 0 END) supply,
       sum(CASE WHEN account_name IN ('escrow_mock','escrow_ecpay','platform_adjustment','platform_revenue','voucher_payable')
              THEN debit_amount-credit_amount ELSE 0 END) expected,
       sum(CASE WHEN account_name='reward_payable' THEN credit_amount-debit_amount ELSE 0 END) clearing,
       sum(CASE WHEN account_name IN ('withdraw_pending','escrow_esun') THEN debit_amount-credit_amount ELSE 0 END) withdrawals
      FROM journal_entries j CROSS JOIN span
      WHERE j.created_at>= (first::timestamp AT TIME ZONE 'Asia/Taipei') AND j.created_at< (stop::timestamp AT TIME ZONE 'Asia/Taipei')
      GROUP BY 1,2
   ), missing AS (
     SELECT (coalesce(t.completed_at,t.created_at) AT TIME ZONE 'Asia/Taipei')::date AS day,count(*) AS absent
     FROM transactions t CROSS JOIN span WHERE t.status='success' AND t.amount>0
       AND coalesce(t.completed_at,t.created_at)>= (first::timestamp AT TIME ZONE 'Asia/Taipei')
       AND coalesce(t.completed_at,t.created_at)< (stop::timestamp AT TIME ZONE 'Asia/Taipei')
       AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.transaction_id=t.id)
       GROUP BY 1
   ), books AS (
    SELECT d.day, count(j.transaction_id) AS entries,coalesce(sum(j.debit),0) debit,coalesce(sum(j.credit),0) credit,
      coalesce(sum(j.supply),0) supply,coalesce(sum(j.expected),0) expected,
      coalesce(sum(j.clearing),0) clearing, coalesce(sum(j.withdrawals),0) withdrawals,
      count(*) FILTER(WHERE j.debit<>j.credit OR j.supply<>j.expected) AS original_broken,
      count(*) FILTER(WHERE j.debit<>j.credit OR j.supply+j.clearing<>j.expected+j.withdrawals) AS broken,
      coalesce(m.absent,0) AS absent
    FROM dates d LEFT JOIN journal j ON j.day=d.day LEFT JOIN missing m ON m.day=d.day GROUP BY d.day,m.absent
   )`;
}
export async function closeDays(db: DbExecutor) {
  const [last] = (
    await db.execute<{ done: boolean }>(
      sql`SELECT EXISTS(SELECT 1 FROM external_day_books WHERE day=${today}-1) done`,
    )
  ).rows;
  if (last.done) return;
  await db.execute(sql`WITH ${dayBooks(sql`coalesce((SELECT max(day)+1 FROM external_day_books),${today}-90)`)}
   INSERT INTO external_day_books(day,totals) SELECT day,to_jsonb(b)-'day'-'original_broken' FROM books b ON CONFLICT DO NOTHING`);
}
export function closedDays(days: number) {
  return sql`(WITH ${dayBooks(sql`${today}-${days}::int`)}
    SELECT coalesce(json_agg(x ORDER BY day DESC),'[]') FROM (
      SELECT b.day,b.entries,b.debit,b.credit,b.supply,b.expected+b.withdrawals AS expected,
        b.clearing,b.broken,b.absent,s.checked_at,
        (s.day IS NOT NULL AND s.totals IS DISTINCT FROM
          CASE WHEN s.totals ? 'clearing' THEN to_jsonb(b)-'day'-'original_broken'
          ELSE (to_jsonb(b)-'day'-'original_broken'-'clearing'-'withdrawals') || jsonb_build_object('broken',b.original_broken)
          END) AS changed
      FROM books b LEFT JOIN external_day_books s USING(day)
    ) x)`;
}

// Nothing below takes a payout decision. No contact details, device identifiers or ticket IDs in the API.
export const watch = sql`
  active_devices AS (
    SELECT t.browser_hash, count(distinct t.member) members,count(distinct t.campaign) campaigns,
      coalesce(sum(c.amount) FILTER(WHERE t.paid_at IS NOT NULL),0) AS coins
    FROM external_tickets t JOIN external_campaigns c ON t.campaign=c.id
    WHERE t.browser_hash IS NOT NULL AND t.issued_at>=now()-interval '24 hours' AND
      (t.verified_at IS NOT NULL OR t.review_state IN ('pending','appealed'))
    GROUP BY t.browser_hash HAVING count(distinct t.member)>1 AND count(distinct t.campaign)>1
  ), rapid AS (
    SELECT sum(c.amount) coins FROM external_tickets t JOIN external_campaigns c ON t.campaign=c.id
      WHERE t.paid_at>=now()-interval '1 hour'
      GROUP BY t.member HAVING count(*)>=3 AND sum(c.amount)>=${limits.award}
  ), decisions AS (
    SELECT t.review_state,t.platform_review,t.appeal IS NOT NULL appealed,t.reviewer IS NOT NULL reviewed,
      t.review_state IN ('pending','appealed') AND c.settled_at IS NULL waiting,
      ${dueAt} AS due,t.review_at >=(SELECT min(day)::timestamp AT TIME ZONE 'Asia/Taipei' FROM calendar) AS in_period
    FROM external_tickets t JOIN external_campaigns c ON c.id=t.campaign WHERE t.review_state IS NOT NULL
  )`;
export const reviewTotals = sql`(SELECT json_build_object(
   'linked',(SELECT count(*) FROM active_devices),'linkedCoins',(SELECT coalesce(sum(coins),0) FROM active_devices),
   'rapid',(SELECT count(*) FROM rapid),'rapidCoins',(SELECT coalesce(sum(coins),0) FROM rapid),
   'pending',count(*) FILTER(WHERE waiting),'openAppeals',count(*) FILTER(WHERE waiting AND appealed),
   'overdue',count(*) FILTER(WHERE waiting AND due<=now()),'next',min(due) FILTER(WHERE waiting),
   'appeals',count(*) FILTER(WHERE in_period AND reviewed AND appealed AND review_state IN ('approved','rejected')),
   'reversed',count(*) FILTER(WHERE in_period AND reviewed AND appealed AND review_state='approved'),
   'resolved',count(*) FILTER(WHERE in_period AND reviewed AND review_state IN ('approved','rejected')),
   'passed',count(*) FILTER(WHERE in_period AND reviewed AND review_state='approved')
 ) FROM decisions)`;
export async function notifyOverdue(db: DbExecutor) {
  await db.execute(sql`WITH due AS (
   INSERT INTO external_review_alerts(ticket,stage) SELECT t.id,t.review_state
    FROM external_tickets t JOIN external_campaigns c ON c.id=t.campaign
    WHERE c.settled_at IS NULL AND t.review_state IN ('pending','appealed') AND ${dueAt}<=now()
    ON CONFLICT DO NOTHING RETURNING ticket
  ) INSERT INTO notifications(user_id,type,title,body,metadata)
   SELECT u.id,'system','外部複核超時','有待處理的複核或申訴超過建議時間，請至外部問卷中心查看。',
     jsonb_build_object('href','/dashboard/external') FROM users u WHERE u.role='admin' AND EXISTS(
      SELECT 1 FROM due d JOIN external_tickets t ON t.id=d.ticket JOIN external_campaigns c ON t.campaign=c.id
      WHERE t.member<>u.id AND c.owner_id<>u.id)`);
}
