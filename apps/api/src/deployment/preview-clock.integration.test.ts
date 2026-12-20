import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { FILL_DRAFTS_DDL } from '../db/fill-drafts';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';

it('wakes only for upcoming in-app, retry or repeat windows and honours closure and mute', async () => {
  const pg = new PGlite();
  try {
    const source = readFileSync('src/deployment/preview-reminder-clock.sql', 'utf8');
    // Run the deployed query against real PostgreSQL semantics, with no
    // extensions, external network calls or live connection.
    const clock = source.match(/CREATE OR REPLACE FUNCTION qw_clock\.has_due\(\)[\s\S]+?\$sql\$;/)![0];
    await pg.exec(FULL_SCHEMA_DDL + FILL_DRAFTS_DDL + 'CREATE SCHEMA qw_clock;' +
      source.match(/CREATE TABLE IF NOT EXISTS qw_clock\.wakes[^;]+;/)![0] +
      clock.replaceAll('qw_preview.', 'public.'));
    const due = async () => (await pg.query<{ due: boolean }>('SELECT qw_clock.has_due() AS due')).rows[0].due;
    expect(await due()).toBe(false);
    await pg.exec(`
      INSERT INTO users(email,role,display_name) VALUES ('test@example.invalid','respondent','test');
      INSERT INTO surveys(surveyor_id,title,status,target_count,reward_points)
        SELECT id,'test','published',10,0 FROM users;
      INSERT INTO fill_drafts(survey_id,owner_hash,scope,revision,payload,expires_at)
        SELECT id,'test','scope',gen_random_uuid(),'dummy',now()+interval '19 minutes' FROM surveys;
      INSERT INTO draft_push_devices(owner_hash,endpoint_hash,sealed,enabled,lead_minutes,repeat_minutes)
        VALUES ('test','target','dummy',true,15,0);
    `);
    expect(await due()).toBe(false);
    await pg.exec("UPDATE surveys SET auto_close_at=now()+interval '16 minutes'");
    expect(await due()).toBe(true);
    await pg.exec(`INSERT INTO draft_delivery_receipts(owner_hash,survey_id,channel,deadline,target_hash,state)
      SELECT 'test',id,'push',floor(extract(epoch FROM auto_close_at)*1000)::bigint,'target','accepted' FROM surveys`);
    expect(await due()).toBe(false);
    await pg.exec("UPDATE draft_delivery_receipts SET state='retry',retry_at=now()+interval '1 minute'");
    expect(await due()).toBe(true);
    await pg.exec('UPDATE draft_push_devices SET enabled=false');
    expect(await due()).toBe(false);
    await pg.exec("INSERT INTO draft_reminder_settings(user_id,owner_hash,lead_minutes) SELECT id,'test',30 FROM users");
    expect(await due()).toBe(true);
    await pg.exec(`UPDATE fill_drafts SET reminded_until=(SELECT floor(extract(epoch FROM auto_close_at)*1000)::bigint FROM surveys),
      reminded_at=now()-interval '15 minutes'`);
    expect(await due()).toBe(false);
    await pg.exec('UPDATE draft_reminder_settings SET repeat_minutes=15');
    expect(await due()).toBe(true);
    await pg.exec('UPDATE surveys SET completed_count=target_count');
    expect(await due()).toBe(false);
    await pg.exec('UPDATE surveys SET completed_count=0,auto_close_at=now()');
    expect(await due()).toBe(false);
  } finally {
    await pg.close();
  }
}, 60000);
