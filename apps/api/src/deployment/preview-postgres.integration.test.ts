import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import { seedPreview } from '../db/database.module';
import { initializePreview } from './preview-postgres';

it('keeps drafts, queued work, leases and receipts across startup, and refuses an incomplete restore', async () => {
  const pg = new PGlite();
  const ref = 'quanwenretentiontest';
  const seed = vi.fn(seedPreview);
  // Execute the same migration with the restricted role and schema as the
  // pooler. The pg driver permits multiple commands in a single simple query.
  const conn = {
    query: async (sql: string) => {
      const results = await pg.exec(sql);
      return results[results.length - 1];
    },
    release: vi.fn(),
  };
  const pool = { connect: async () => conn } as unknown as Pool;
  try {
    await pg.exec(`CREATE ROLE qw_preview_app NOINHERIT;
      CREATE SCHEMA qw_preview;
      GRANT USAGE, CREATE ON SCHEMA qw_preview TO qw_preview_app;
      CREATE TABLE qw_preview.preview_identity(project_ref text PRIMARY KEY);
      INSERT INTO qw_preview.preview_identity VALUES ('quanwenretentiontest');
      GRANT SELECT ON qw_preview.preview_identity TO qw_preview_app;
      SET ROLE qw_preview_app;`);
    const boot = (identity = ref) => initializePreview(pool, identity, '000', seed);
    await expect(boot('a'.repeat(20))).rejects.toThrow('identity');
    expect(seed).not.toHaveBeenCalled();
    await boot();
    await pg.exec(`INSERT INTO editor_draft_versions(owner_id,scope,version,content)
      VALUES ('22222222-2222-2222-2222-222222222222','new',1,'{"title":"保留測試"}');
      INSERT INTO fill_drafts(survey_id,owner_hash,scope,revision,payload,expires_at)
        SELECT id,'owner','form',gen_random_uuid(),'sealed',now()+interval '1 day' FROM surveys LIMIT 1;
      INSERT INTO recovery_jobs(kind,ref,state,attempts,lease,due_at,reason) VALUES
        ('audit','qa-review','running',2,gen_random_uuid(),now()+interval '3 minutes','retry'),
        ('reward','qa-pending','ready',1,null,now()+interval '5 minutes','budget'),
        ('reconcile','2026-01-01','done',1,null,now(),'balanced');`);
    const state = async () => (await pg.query(`SELECT
      (SELECT jsonb_agg(j ORDER BY j.ref) FROM recovery_jobs j) AS jobs,
      (SELECT jsonb_agg(d) FROM editor_draft_versions d) AS drafts,
      (SELECT jsonb_agg(f) FROM fill_drafts f) AS fills,
      (SELECT jsonb_agg(c ORDER BY c.response_id) FROM preview_reward_checks c) AS checks,
      (SELECT jsonb_agg(t ORDER BY t.id) FROM transactions t) AS ledger`)).rows;
    const before = await state();
    await boot();
    expect(await state()).toEqual(before);
    await pg.exec('ALTER TABLE recovery_jobs RENAME TO recovery_jobs_backup');
    await expect(boot()).rejects.toThrow('Incomplete preview schema');
    await pg.exec('ALTER TABLE recovery_jobs_backup RENAME TO recovery_jobs');
    expect(await state()).toEqual(before);
    expect(seed).toHaveBeenCalledOnce();
  } finally {
    await pg.close();
  }
}, 90000);
