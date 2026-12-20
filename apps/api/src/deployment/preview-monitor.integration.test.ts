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
    expect(await due()).toBe(false);
  } finally {
    await pg.close();
  }
}, 60000);
