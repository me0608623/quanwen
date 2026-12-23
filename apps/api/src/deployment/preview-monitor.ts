import { inconsistentAwards } from '../wallet/settlement-integrity';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';

// Only installed in the identity-checked test schema. No backup payloads,
// paths, respondent identifiers or provider details are stored here.
// This exact pre-existing demo credit was already included in the wallet.
// Never touch the wallet, create a new credit or repair a partial journal.
// Initialization holds the preview migration lock throughout this statement.
export const STORE_OPENING_DDL = `
 WITH opening AS (
   SELECT t.id,t.user_id,t.amount,t.completed_at FROM transactions t JOIN wallets w ON w.user_id=t.user_id
   WHERE t.id='55555555-5555-5555-5555-555555555505' AND t.user_id='11111111-1111-1111-1111-111111111111'
   AND t.type='points_in' AND t.status='success' AND t.amount=500 AND t.note='禮券商城體驗積分'
   AND t.related_response_id IS NULL AND t.related_survey_id IS NULL AND t.external_provider IS NULL
   AND t.completed_at IS NOT NULL AND NOT EXISTS (SELECT FROM journal_entries j WHERE j.transaction_id=t.id)
   AND w.points_balance=t.amount+(SELECT coalesce(sum(credit_amount-debit_amount),0) FROM journal_entries
       WHERE account_name='points_wallet_'||t.user_id::text)
   FOR UPDATE OF t,w
 )
 INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount,created_at)
 SELECT id,'points_liability',amount,0,completed_at FROM opening UNION ALL
 SELECT id,'points_wallet_'||user_id::text,0,amount,completed_at FROM opening;
`;

export const MONITOR_DDL = `
 CREATE TABLE IF NOT EXISTS preview_backup_runs (
   id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
   finished_at timestamptz NOT NULL DEFAULT now(),
   ok boolean, tables_checked int NOT NULL DEFAULT 0,
   phase text NOT NULL CHECK(phase IN ('installed','key','capture','restore','save','report','complete')),
   CHECK ((ok IS NULL AND phase='installed') OR (ok IS TRUE AND phase='complete' AND tables_checked>0)
     OR (ok IS FALSE AND phase NOT IN ('installed','complete')))
 );
 CREATE UNIQUE INDEX IF NOT EXISTS preview_monitor_installed ON preview_backup_runs(phase) WHERE phase='installed';
 INSERT INTO preview_backup_runs(phase) VALUES ('installed') ON CONFLICT DO NOTHING;
 CREATE TABLE IF NOT EXISTS preview_dr_health (
   singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), started_at timestamptz NOT NULL DEFAULT now(),
   observed_at timestamptz, verified timestamptz, restored timestamptz, tables_checked integer,
   CHECK(restored IS NULL OR (verified IS NOT NULL AND restored<=verified AND tables_checked>0))
 );
 INSERT INTO preview_dr_health(singleton) VALUES (true) ON CONFLICT DO NOTHING;
 CREATE TABLE IF NOT EXISTS preview_incidents (
   code text PRIMARY KEY, opened_at timestamptz NOT NULL DEFAULT now()
 );
 CREATE OR REPLACE VIEW preview_signals AS
 WITH recent AS (
   SELECT survey_id, count(*) FILTER (WHERE anti_cheat_score>=80 OR status='rejected') AS flagged
   FROM survey_responses WHERE submitted_at>now()-interval '1 hour' AND status<>'in_progress' GROUP BY survey_id
 ), balances AS (
   SELECT user_id::text AS owner,cash_balance AS cash,locked_cash AS locked FROM wallets
   UNION ALL SELECT substr(account_name,8),debit_amount-credit_amount,0
     FROM journal_entries WHERE left(account_name,7)='wallet_'
   UNION ALL SELECT t.user_id::text,0,j.debit_amount-j.credit_amount
     FROM journal_entries j JOIN transactions t ON t.id=j.transaction_id
     WHERE j.account_name IN ('survey_escrow','stage_refund_hold')
 ), gaps AS (
   SELECT abs(sum(cash))+abs(sum(locked)) AS diff FROM balances GROUP BY owner
 ), journals AS (
   SELECT t.id,t.type IN ('points_in','points_spend') AS points FROM transactions t LEFT JOIN journal_entries j ON j.transaction_id=t.id
   WHERE t.status='success' GROUP BY t.id
   HAVING count(j.id)=0 OR sum(j.debit_amount)<>sum(j.credit_amount)
 ), spikes AS (
   SELECT enterprise_id,store FROM coupon_redemptions
   WHERE redeemed_at>now()-interval '5 minutes' GROUP BY enterprise_id,store HAVING count(*)>=10
 ), inconsistent AS (
   SELECT c.id FROM user_coupons c JOIN merchant_campaigns m ON m.survey_id=c.survey_id
   LEFT JOIN coupon_redemptions r ON r.coupon_id=c.id
   WHERE c.code ~ '^QW-[A-F0-9]{20}$' AND ((c.status='used')<>(r.coupon_id IS NOT NULL)
     OR r.enterprise_id<>m.enterprise_id OR r.redeemed_at<c.acquired_at OR r.redeemed_at>=c.expires_at)
 )
 SELECT (SELECT coalesce(sum(flagged),0) FROM recent) AS flagged,
   (SELECT count(*) FROM recent WHERE flagged>=5) AS bursts,
   (SELECT count(*) FROM survey_responses WHERE status='pending_review' AND submitted_at<now()-interval '30 minutes') AS overdue,
   (SELECT count(*) FROM journals WHERE NOT points) AS unbalanced,(SELECT coalesce(sum(diff),0) FROM gaps) AS difference,
   (SELECT count(*) FROM inconsistent) AS inconsistent,(SELECT count(*) FROM spikes) AS spikes,
   (SELECT count(*) FROM recovery_jobs WHERE state='manual') AS manual,
   (SELECT count(*) FROM recovery_jobs WHERE state IN ('running','ready') AND due_at<now()-interval '15 minutes') AS late,
   (SELECT count(*) FROM recovery_jobs WHERE state IN ('running','ready')) AS outstanding,
   (SELECT count(*) FROM journals WHERE points) AS point_gaps;
 CREATE OR REPLACE VIEW preview_issues AS
   WITH latest AS (SELECT * FROM preview_backup_runs ORDER BY finished_at DESC,id DESC LIMIT 1), signals AS MATERIALIZED (SELECT * FROM preview_signals)
   SELECT 'backup' AS code, '備份或還原驗證失敗，請查閱備份主機的執行紀錄。' AS message
     FROM latest WHERE ok IS FALSE
   UNION ALL SELECT 'backup','超過 26 小時沒有成功驗證的備份，請檢查排程與備份主機。'
     FROM latest WHERE ok IS NOT FALSE AND finished_at<now()-interval '26 hours'
   UNION ALL SELECT 'offsite','已超過 50 小時沒有異地核對成功的快照，請確認上傳紀錄。'
     FROM preview_dr_health WHERE coalesce(verified,started_at)<now()-interval '50 hours'
   UNION ALL SELECT 'restore','已超過 8 天沒有通過異地還原的快照，請安排隔離還原。'
     FROM preview_dr_health WHERE coalesce(restored,started_at)<now()-interval '8 days'
   UNION ALL SELECT 'legacy','歷史獎勵有新增入帳、憑證差異或重試任務，請停止補發並核對原始紀錄。'
     WHERE EXISTS (SELECT 1 FROM preview_reward_checks c JOIN survey_responses r ON r.id=c.response_id
       WHERE EXISTS (SELECT 1 FROM recovery_jobs j WHERE j.kind='reward' AND j.ref=c.response_id::text AND j.state IN ('ready','running'))
       OR EXISTS (SELECT 1 FROM transactions t WHERE t.related_response_id=c.response_id AND t.type='reward_in'
          AND t.status='success' AND t.id IS DISTINCT FROM c.receipt_id)
       OR (c.evidence='linked' AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id=c.receipt_id
          AND t.related_response_id=r.id AND t.related_survey_id=r.survey_id AND t.user_id=r.respondent_id
          AND t.amount=c.amount AND t.type='reward_in' AND t.status='success'
          AND (SELECT sum(credit_amount-debit_amount) FROM journal_entries WHERE transaction_id=t.id)=0
          AND (SELECT sum(credit_amount-debit_amount) FROM journal_entries WHERE transaction_id=t.id
               AND account_name='wallet_'||t.user_id::text)=t.amount)))
   UNION ALL SELECT 'jobs','有背景分析延遲超過 5 分鐘，請檢查報告排程。'
     WHERE EXISTS (SELECT FROM preview_ai_jobs WHERE state IN ('queued','running','retry') AND due<now()-interval '5 minutes')
   UNION ALL SELECT 'report','有 AI 報告逾時未完成。請先檢查已儲存的報告與額度，再重新產生。'
     WHERE EXISTS (SELECT FROM preview_report_requests WHERE report_time IS NULL AND expires_at<now()-interval '5 minutes')
   UNION ALL SELECT 'manual','有背景任務需要人工複核，請檢查審核與發獎紀錄。'
     WHERE EXISTS (SELECT FROM recovery_jobs WHERE state='manual')
   UNION ALL SELECT 'late','背景任務逾期超過 15 分鐘，請檢查處理進度。'
     WHERE EXISTS (SELECT FROM recovery_jobs WHERE state IN ('running','ready') AND due_at<now()-interval '15 minutes')
   UNION ALL SELECT 'award_mismatch','問卷獎勵收款人、扣款或分錄不符，請先核對交易再結算。'
     WHERE EXISTS (${inconsistentAwards('all')})
   UNION ALL SELECT 'refund','測試退款已等待超過 30 分鐘，請先核對綠界狀態，避免重複操作。'
     WHERE EXISTS (SELECT FROM transactions WHERE external_provider='ecpay_stage_refund' AND status='processing'
       AND created_at<now()-interval '30 minutes')
   UNION ALL SELECT 'submissions','同一問卷 1 小時內至少 5 份高風險或退件，請核對填答品質。' FROM signals WHERE bursts>0
   UNION ALL SELECT 'pending','有填答待審超過 30 分鐘，請檢查人工複核佇列。' FROM signals WHERE overdue>0
   UNION ALL SELECT 'books','問幣逐戶餘額或交易分錄有差異，請到對帳頁核對。' FROM signals WHERE unbalanced>0 OR difference>0
   UNION ALL SELECT 'points','積分交易缺少分錄或借貸不平衡，請核對積分交易紀錄。' FROM signals WHERE point_gaps>0
   UNION ALL SELECT 'tickets','企業券的使用狀態、店家或核銷時間有異常，請查核核銷紀錄。' FROM signals WHERE inconsistent>0
   UNION ALL SELECT 'volume','同一門市 5 分鐘內至少 10 筆核銷，請確認門市人流與核銷紀錄。' FROM signals WHERE spikes>0;
 GRANT SELECT ON preview_issues,preview_incidents TO postgres;
`;

export async function monitorPreview(db: AppDb) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.preview.monitor'))`);
    // One notification per active incident. Only a recovery re-arms it.
    await tx.execute(sql`WITH issues AS MATERIALIZED (SELECT * FROM preview_issues),
     resolved AS (DELETE FROM preview_incidents i WHERE NOT EXISTS (SELECT FROM issues WHERE code=i.code)),
     opened AS (INSERT INTO preview_incidents(code) SELECT code FROM issues ON CONFLICT DO NOTHING RETURNING code)
     INSERT INTO notifications(user_id,type,title,body,metadata)
     SELECT u.id,'system','預覽站營運提醒',i.message,jsonb_build_object('incident',i.code)
     FROM opened o JOIN issues i USING(code) CROSS JOIN users u
     WHERE u.role='admin' AND u.deleted_at IS NULL`);
  });
}
export async function monitorStatus(db: AppDb) {
  const result = await db.execute(sql`SELECT json_build_object(
  'signals',(SELECT row_to_json(signals) FROM preview_signals signals),
  'observedAt',now(),
  'checkedAt',(SELECT max(finished_at) FROM preview_backup_runs WHERE ok IS TRUE),
  'dr',(SELECT json_build_object('verified',verified,'restored',restored,'tables',tables_checked,'observed',observed_at) FROM preview_dr_health),
  'tables',(SELECT tables_checked FROM preview_backup_runs WHERE ok IS TRUE ORDER BY finished_at DESC,id DESC LIMIT 1),
  'issues',coalesce((SELECT json_agg(message ORDER BY code) FROM preview_issues),'[]'::json)
 ) AS data`);
  return result.rows[0].data;
}
