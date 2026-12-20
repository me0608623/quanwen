import { WORK_QUEUE_DDL } from '../db/work-queue';
import { Pool, type ClientBase } from 'pg';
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
      AND NOT has_table_privilege(current_user, 'qw_preview.preview_identity', 'UPDATE')`);
  if (rows.length !== 1 || rows[0].project_ref !== ref) throw new Error('Preview identity mismatch');
}

export async function initializePreview(pool: Pool, ref: string, password: string,
  seed: (client: PreviewExecutor, password: string) => Promise<void>) {
  const client = await pool.connect();
  try {
    await checkIdentity(client, ref);
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('quanwen-preview-schema'))");
    const { rows } = await client.query("SELECT to_regclass('qw_preview.users') AS existing");
    if (!rows[0].existing) {
      await seed({ exec: sql => client.query(sql), query: sql => client.query(sql) }, password);
    }
    await client.query(EDITOR_VERSIONS_DDL);
    await client.query(WORK_QUEUE_DDL);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
