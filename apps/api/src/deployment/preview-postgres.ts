import { LIFECYCLE_DDL } from '../db/preview-lifecycle';
import { PROOF_DDL } from '../mutual/proof-image';
import { EXTERNAL_DDL } from '../db/preview-external';
import { CALIBRATION_DDL } from '../db/preview-calibration';
import { PILOT_DDL } from '../db/preview-pilot';
import { MONITOR_DDL, STORE_OPENING_DDL } from './preview-monitor';
import { GROWTH_DDL } from '../db/preview-growth';
import { COMMERCE_DDL } from '../db/preview-commerce';
import { PREVIEW_REWARDS_DDL } from '../db/preview-rewards';
import { WORK_QUEUE_DDL } from '../db/work-queue';
import { Pool, type ClientBase } from 'pg';
import { FILL_DRAFTS_DDL } from '../db/fill-drafts';
import { EDITOR_VERSIONS_DDL } from '../db/editor-versions';

export interface PreviewExecutor {
  exec(statement: string): Promise<unknown>;
  query<T extends Record<string, unknown>>(statement: string): Promise<{ rows: T[] }>;
}

// Session pooler only. Never use DATABASE_URL, a production role, or public.
export function connectPreview(env: NodeJS.ProcessEnv = process.env) {
  const ref = env.QW_TEST_PROJECT_REF;
  const host = env.QW_TEST_POOLER;
  if (env.QUANWEN_PREVIEW !== '1' || env.RENDER_SERVICE_ID !== 'srv-dcigej4ipgvc7391fb30' ||
      env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
      env.DATABASE_URL !== 'postgres://127.0.0.1:1/disabled' ||
      !ref || !/^[a-z]{20}$/.test(ref) ||
      !host || !/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) ||
      (env.QW_TEST_PASSWORD?.length ?? 0) < 32 || (env.QW_TEST_DEMO_PASSWORD?.length ?? 0) < 16) {
    throw new Error('Refusing unverified preview configuration');
  }
  return new Pool({
    host, port: 5432, database: 'postgres', user: 'qw_preview_app.' + ref,
    password: env.QW_TEST_PASSWORD, max: 4, connectionTimeoutMillis: 10000,
    ssl: { rejectUnauthorized: true, ca: env.QW_TEST_CA?.replace(/\\n/g, '\n') },
    onConnect: client => checkIdentity(client, ref),
  });
}

export async function checkIdentity(client: ClientBase, ref: string) {
  await client.query('SET search_path TO qw_preview');
  const { rows } = await client.query(`SELECT project_ref FROM qw_preview.preview_identity
    WHERE current_schema()='qw_preview' AND current_user='qw_preview_app'
      AND NOT has_table_privilege(current_user, 'qw_preview.preview_identity', 'INSERT,UPDATE,DELETE,TRUNCATE')
      AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user
        AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls))`);
  if (rows.length !== 1 || rows[0].project_ref !== ref) throw new Error('Preview identity mismatch');
}

export async function initializePreview(pool: Pool, ref: string, password: string,
  seed: (client: PreviewExecutor, password: string) => Promise<void>) {
  const client = await pool.connect();
  try {
    await checkIdentity(client, ref);
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('quanwen-preview-schema'))");
    const { rows: [schema] } = await client.query(`SELECT
      to_regclass('qw_preview.users') AS existing,
      to_regclass('qw_preview.preview_reward_checks') AS migrated,
      to_regclass('qw_preview.editor_draft_versions') AS drafts,
      to_regclass('qw_preview.recovery_jobs') AS jobs,
      EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='qw_preview'
        AND tablename<>'preview_identity') AS populated`);
    // Do not mistake a partial restore for first boot, or silently replace
    // persisted drafts and job history with empty tables.
    if ((!schema.existing && schema.populated) || (schema.migrated && (!schema.jobs || !schema.drafts))) {
      throw new Error('Incomplete preview schema. Restore the test backup before starting.');
    }
    if (!schema.existing) {
      await seed({ exec: sql => client.query(sql), query: sql => client.query(sql) }, password);
    }
    await client.query(EDITOR_VERSIONS_DDL);
    await client.query(WORK_QUEUE_DDL);
    await client.query(FILL_DRAFTS_DDL);
    await client.query(PREVIEW_REWARDS_DDL);
    await client.query(COMMERCE_DDL);
    await client.query(GROWTH_DDL);
    await client.query(PILOT_DDL);
    await client.query(PROOF_DDL);
    await client.query(CALIBRATION_DDL);
    await client.query(EXTERNAL_DDL);
    await client.query(STORE_OPENING_DDL);
    await client.query(MONITOR_DDL);
    await client.query(LIFECYCLE_DDL);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
