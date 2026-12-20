import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';

// Only installed in the identity-checked test schema. No backup payloads,
// paths, respondent identifiers or provider details are stored here.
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
 CREATE TABLE IF NOT EXISTS preview_incidents (
   code text PRIMARY KEY, opened_at timestamptz NOT NULL DEFAULT now()
 );
 CREATE OR REPLACE VIEW preview_issues AS
   WITH latest AS (SELECT * FROM preview_backup_runs ORDER BY finished_at DESC,id DESC LIMIT 1)
   SELECT 'backup' AS code, '備份或還原驗證失敗，請查閱備份主機的執行紀錄。' AS message
     FROM latest WHERE ok IS FALSE
   UNION ALL SELECT 'backup','超過 26 小時沒有成功驗證的備份，請檢查排程與備份主機。'
     FROM latest WHERE ok IS NOT FALSE AND finished_at<now()-interval '26 hours'
   UNION ALL SELECT 'manual','有背景任務需要人工複核，請檢查審核與發獎紀錄。'
     WHERE EXISTS (SELECT FROM recovery_jobs WHERE state='manual')
   UNION ALL SELECT 'late','背景任務逾期超過 15 分鐘，請檢查處理進度。'
     WHERE EXISTS (SELECT FROM recovery_jobs WHERE state IN ('running','ready') AND due_at<now()-interval '15 minutes')
   UNION ALL SELECT 'refund','測試退款已等待超過 30 分鐘，請先核對綠界狀態，避免重複操作。'
     WHERE EXISTS (SELECT FROM transactions WHERE external_provider='ecpay_stage_refund' AND status='processing'
       AND created_at<now()-interval '30 minutes');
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
  'checkedAt',(SELECT max(finished_at) FROM preview_backup_runs WHERE ok IS TRUE),
  'tables',(SELECT tables_checked FROM preview_backup_runs WHERE ok IS TRUE ORDER BY finished_at DESC,id DESC LIMIT 1),
  'issues',coalesce((SELECT json_agg(message ORDER BY code) FROM preview_issues),'[]'::json)
 ) AS data`);
  return result.rows[0].data;
}
