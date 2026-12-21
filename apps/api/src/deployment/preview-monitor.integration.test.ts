import { COMMERCE_DDL } from '../db/preview-commerce';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { expect, it } from 'vitest';
import type { AppDb } from '../db';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { PREVIEW_WALLET_DDL } from '../db/preview-wallet';
import { WORK_QUEUE_DDL } from '../db/work-queue';
import { MONITOR_DDL, monitorPreview, monitorStatus } from './preview-monitor';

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
        WORK_QUEUE_DDL +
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
    expect(await due()).toBe(false);
  } finally {
    await pg.close();
  }
}, 60000);
