import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { pilotEnabled } from '../responses/pilot-access';
import { runtime } from '../common/runtime-signals';

const web = 'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app';
type Check = 'checking' | 'ok' | 'error' | 'local';
let deployment: { state: Check; at: number | null; tries: number } = { state: 'local', at: null, tries: 0 };

// Only the known test backend may make a read-only, credential-free request to
// the branch alias. Verify both sides after boot, including during a rolling deploy.
export async function deploymentCheck(db: DbExecutor, sha: string) {
  await db.execute(sql`SELECT s.id,r.status,d.revision,j.state FROM surveys s
    LEFT JOIN survey_responses r ON false LEFT JOIN fill_drafts d ON false
    LEFT JOIN recovery_jobs j ON false LIMIT 1`);
  const get = (path: string) => fetch(web + path, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(11000),
  });
  const [front, status] = await Promise.all([get('/'), get('/api/v1/preview-status')]);
  if (!front.ok || !status.ok) return false;
  const info = await status.json();
  return info?.commit === sha && info?.webCommit === sha && info?.database === 'supabase' &&
    (await front.text()).includes('探索問卷');
}

export function checkAfterBoot(db: DbExecutor) {
  const sha = process.env.RENDER_GIT_COMMIT;
  if (!sha || process.env.QUANWEN_PREVIEW !== '1' || process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
    process.env.RENDER_SERVICE_ID !== 'srv-dcigej4ipgvc7391fb30' ||
    process.env.QW_TEST_PROJECT_REF !== 'ocjpoevqxedjglxarteh') return;
  deployment = { state: 'checking', at: null, tries: 0 };
  async function run() {
    const ok = await deploymentCheck(db, sha!).catch(() => false);
    const tries = deployment.tries + 1;
    deployment = { state: ok ? 'ok' : tries >= 6 ? 'error' : 'checking', at: Date.now(), tries };
    if (!ok && tries < 6) setTimeout(run, tries * 15000).unref();
    console.log(JSON.stringify({ msg: 'preview_smoke', ...deployment }));
  }
  setTimeout(run, 5000).unref();
}

export async function runtimeHealth(db: DbExecutor) {
  if (!pilotEnabled()) throw new NotFoundException();
  const started = Date.now();
  const result = { ...runtime.snapshot(started), deployment, at: started,
    uptime: Math.floor(process.uptime()), commit: process.env.RENDER_GIT_COMMIT?.slice(0,7) ?? null };
  try {
    await db.execute(sql`SELECT 1`);
    const latency = Date.now() - started;
    const { rows } = await db.execute(sql`WITH kinds(kind) AS (VALUES ('audit'), ('reward'), ('reconcile'))
      SELECT k.kind,
        count(*) FILTER (WHERE state='ready')::int AS ready,
        count(*) FILTER (WHERE state='running')::int AS running,
        count(*) FILTER (WHERE state='running' AND due_at<=now())::int AS expired,
        count(*) FILTER (WHERE state IN ('ready','running') AND due_at<now()-interval '15 minutes')::int AS late,
        count(*) FILTER (WHERE state='manual')::int AS manual,
        count(*) FILTER (WHERE state='done' AND updated_at>=now()-interval '24 hours' AND attempts>1)::int AS recovered,
        count(*) FILTER (WHERE state='done' AND updated_at>=now()-interval '24 hours' AND reason='mismatch')::int AS mismatch
      FROM kinds k LEFT JOIN recovery_jobs j ON j.kind=k.kind GROUP BY k.kind ORDER BY k.kind`);
    return { ...result, latency, jobs: rows };
  } catch {
    return { ...result, latency: null, jobs: null };
  }
}
