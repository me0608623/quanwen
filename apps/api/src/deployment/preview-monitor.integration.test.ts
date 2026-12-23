import { CALIBRATION_DDL } from '../db/preview-calibration';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it } from 'vitest';
import type { AppDb } from '../db';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { PREVIEW_REWARDS_DDL } from '../db/preview-rewards';
import { WORK_QUEUE_DDL } from '../db/work-queue';
import { STORE_OPENING_DDL, MONITOR_DDL, monitorPreview, monitorStatus } from './preview-monitor';

it('wakes on incident transitions, not on every check, and never notifies respondents', async () => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as AppDb;
  try {
    const source = readFileSync('src/deployment/preview-monitor-clock.sql', 'utf8');
    const hasDue = source.match(/CREATE OR REPLACE FUNCTION qw_clock\.monitor_due\(\)[\s\S]+?\$sql\$;/)![0];
    await pg.exec(
      FULL_SCHEMA_DDL +
        PREVIEW_WALLET_DDL +
        COMMERCE_DDL +
        WORK_QUEUE_DDL + PREVIEW_REWARDS_DDL + CALIBRATION_DDL +
        MONITOR_DDL +
        MONITOR_DDL +
        'CREATE SCHEMA qw_clock; CREATE TABLE qw_clock.wakes(requested_at timestamptz);' +
        hasDue.replaceAll('qw_preview.', 'public.'),
    );
    await pg.exec(`INSERT INTO users(email,role,display_name) VALUES ('a@example.invalid','admin','admin'),('r@example.invalid','respondent','test');
   INSERT INTO preview_backup_runs(ok,phase,tables_checked) VALUES(true,'complete',59);`);
    const due = async () =>
      (await pg.query<{ due: boolean }>('SELECT qw_clock.monitor_due() AS due')).rows[0].due;
    const roles = async () =>
      (
        await pg.query<{ role: string }>('SELECT role FROM notifications n JOIN users u ON n.user_id=u.id')
      ).rows.map((x) => x.role);
    expect(await due()).toBe(false);
    expect(await monitorStatus(db)).toMatchObject({ tables: 59, issues: [] });
    await pg.exec("UPDATE preview_dr_health SET verified=now()-interval '51 hours', restored=now()-interval '9 days', tables_checked=59");
    expect(await due()).toBe(true);
    expect(await monitorStatus(db)).toMatchObject({dr:{tables:59},issues:[expect.stringContaining('50 小時'),expect.stringContaining('8 天')]});
    await pg.exec("UPDATE preview_dr_health SET verified=now(), restored=now()");
    expect(await due()).toBe(false);
    await pg.exec(`UPDATE preview_backup_runs SET finished_at=now()-interval '27 hours';
     INSERT INTO qw_clock.wakes VALUES(now());`);
    expect(await due()).toBe(false);
    await pg.exec('DELETE FROM qw_clock.wakes');
    expect(await due()).toBe(true);
    await Promise.all([monitorPreview(db), monitorPreview(db)]);
    expect(await due()).toBe(false);
    expect(await roles()).toEqual(['admin']);
    await pg.exec(`INSERT INTO preview_backup_runs(ok,phase) VALUES(false,'restore');`);
    await monitorPreview(db);
    expect(await roles()).toEqual(['admin']);
    await pg.exec(`INSERT INTO preview_backup_runs(ok,phase,tables_checked) VALUES(true,'complete',59);`);
    expect(await due()).toBe(true);
    await monitorPreview(db);
    expect(await due()).toBe(false);
    await pg.exec(`INSERT INTO preview_backup_runs(ok,phase) VALUES(false,'capture');
    INSERT INTO recovery_jobs(kind,ref,state,due_at) VALUES('reward','one','manual',now()),('audit','two','running',now()-interval '20 minutes');
    INSERT INTO transactions(type, user_id,amount,status,external_provider,created_at)
      SELECT 'refund',id,100,'processing','ecpay_stage_refund',now()-interval '35 minutes' FROM users WHERE role='admin';`);
    expect(await due()).toBe(true);
    await monitorPreview(db);
    await monitorPreview(db);
    expect(await roles()).toEqual(Array(5).fill('admin'));
    await pg.exec(`INSERT INTO wallets(user_id,cash_balance) SELECT id,7 FROM users WHERE role='admin';
      INSERT INTO transactions(type,user_id,amount,status) SELECT 'deposit',id,7,'success' FROM users WHERE role='admin';
      INSERT INTO users(email,role,display_name) SELECT i||'@pilot.invalid','respondent','tester' FROM generate_series(1,10) i;
      INSERT INTO surveys(surveyor_id,title,status) SELECT id,'demo','published' FROM users WHERE role='admin';
      INSERT INTO survey_responses(survey_id,respondent_id,status,anti_cheat_score,submitted_at)
        SELECT s.id,u.id,'pending_review',90,now()-interval '35 minutes' FROM surveys s,users u WHERE u.email LIKE '%@pilot.invalid';
      INSERT INTO promotion_enterprises(owner_id,name,contact,registration,registration_key,website,status)
        SELECT id,'test','test','test','test','test','approved' FROM users WHERE role='admin';
      INSERT INTO merchant_campaigns SELECT s.id,e.id,now() FROM surveys s,promotion_enterprises e;
      INSERT INTO user_coupons(user_id,survey_id,title,code,status)
        SELECT respondent_id,survey_id,'demo','QW-'||upper(left(replace(id::text,'-',''),20)),'used' FROM survey_responses;
      INSERT INTO coupon_redemptions(coupon_id,enterprise_id,operator_id,store,visit)
        SELECT c.id,e.id,e.owner_id,'store','new' FROM user_coupons c,promotion_enterprises e;
      UPDATE user_coupons SET status='active' WHERE id=(SELECT id FROM user_coupons LIMIT 1);`);
    expect(await monitorStatus(db)).toMatchObject({signals:{flagged:10,bursts:1,overdue:10,unbalanced:1,difference:7,inconsistent:1,spikes:1,late:1,manual:1}});
    expect(await due()).toBe(true);
    await monitorPreview(db);
    await monitorPreview(db);
    expect(await roles()).toEqual(Array(10).fill('admin'));
    await pg.exec(`INSERT INTO users(id,email,role,display_name) VALUES ('11111111-1111-1111-1111-111111111111','fixture@example.invalid','respondent','tester');
      INSERT INTO wallets(user_id,points_balance) VALUES('11111111-1111-1111-1111-111111111111',490);
      INSERT INTO transactions(id,user_id,type,status,amount,note,completed_at)
      VALUES('55555555-5555-5555-5555-555555555505','11111111-1111-1111-1111-111111111111','points_in','success',500,'禮券商城體驗積分',now());`);
    await pg.exec(STORE_OPENING_DDL);
    expect(await monitorStatus(db)).toMatchObject({signals:{point_gaps:1,unbalanced:1}});
    await pg.exec("UPDATE wallets SET points_balance=500 WHERE points_balance=490");
    await pg.exec(STORE_OPENING_DDL+STORE_OPENING_DDL);
    expect(await monitorStatus(db)).toMatchObject({signals:{point_gaps:0,unbalanced:1}});
    const actual=await pg.query(`SELECT w.points_balance,count(j.id)::int AS lines,sum(j.credit_amount)::int AS cr,sum(j.debit_amount)::int AS dr
      FROM transactions t JOIN wallets w ON t.user_id=w.user_id JOIN journal_entries j ON j.transaction_id=t.id
      WHERE t.id='55555555-5555-5555-5555-555555555505' GROUP BY w.id`);
    expect(actual.rows).toEqual([{points_balance:500,lines:2,cr:500,dr:500}]);
    expect(await due()).toBe(false);
    await pg.exec(`INSERT INTO preview_report_requests(request_key,lease,expires_at,report_time)
      VALUES('saved',gen_random_uuid(),now()-interval '1 hour',now()),('running',gen_random_uuid(),now()+interval '2 minutes',null);`);
    expect(await due()).toBe(false);
    await pg.exec("UPDATE preview_report_requests SET expires_at=now()-interval '6 minutes'");
    expect(await due()).toBe(true);
    await Promise.all([monitorPreview(db),monitorPreview(db)]);
    const reports=await pg.query("SELECT count(*)::int AS n FROM notifications WHERE metadata->>'incident'='report'");
    expect(reports.rows).toEqual([{n:1}]);
    expect(await due()).toBe(false);
  } finally {
    await pg.close();
  }
}, 60000);
