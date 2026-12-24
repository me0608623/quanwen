import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { pilotEnabled } from '../responses/pilot-access';
import { runtime } from '../common/runtime-signals';

const web = 'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app';
type Check = 'checking' | 'waiting' | 'mismatch' | 'ok' | 'error' | 'local';
let deployment: { state: Check; at: number | null; tries: number } = { state: 'local', at: null, tries: 0 };
let expected: string | undefined;
let boot = 0;
let webState: 'waiting' | 'ok' | 'mismatch' = 'waiting';

function report(state: Check, tries: number) {
  deployment = { state, at: Date.now(), tries };
  console.log(JSON.stringify({ msg: 'preview_smoke', ...deployment }));
}

// The branch alias is behind Vercel SSO. Only the authenticated branch proxy
// may report its build. Never treat a sign-in redirect as evidence of health.
export function observePreviewBuild(origin?: string, commit?: string) {
  if (!expected || origin !== web || !commit || !/^[a-f0-9]{40}$/.test(commit)) return;
  const state = expected === commit ? 'ok' : 'mismatch';
  if (state === webState) return;
  webState = state;
  // Even a verified web request cannot clear a failed database check.
  if (['waiting','mismatch','ok'].includes(deployment.state)) report(state, deployment.tries);
}

export function checkAfterBoot(db: DbExecutor) {
  const sha = process.env.RENDER_GIT_COMMIT;
  if (!sha || process.env.QUANWEN_PREVIEW !== '1' || process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
    process.env.RENDER_SERVICE_ID !== 'srv-dcigej4ipgvc7391fb30' ||
    process.env.QW_TEST_PROJECT_REF !== 'ocjpoevqxedjglxarteh') return;
  const runId = ++boot;
  expected = sha;
  webState = 'waiting';
  deployment = { state: 'checking', at: null, tries: 0 };
  async function run() {
    if (runId !== boot) return;
    const tries = deployment.tries + 1;
    try {
      await db.execute(sql`SELECT s.id,r.status,d.revision,j.state,t.started_at FROM surveys s
        LEFT JOIN survey_responses r ON false LEFT JOIN fill_drafts d ON false
        LEFT JOIN preview_report_requests a ON false LEFT JOIN recovery_jobs j ON false LEFT JOIN task_recommendations t ON false LIMIT 1`);
      if (runId === boot) report(webState, tries);
    } catch {
      if (runId !== boot) return;
      report(tries >= 6 ? 'error' : 'checking', tries);
      // An extended outage should remain visible, then clear after a fresh
      // schema check. Keep probing independently of user traffic.
      setTimeout(run, tries < 6 ? tries * 15000 : 300_000).unref();
    }
  }
  void run();
}

export async function runtimeHealth(db: DbExecutor) {
  if (!pilotEnabled()) throw new NotFoundException();
  const started = Date.now();
  const { rss, heapUsed } = process.memoryUsage();
  const result = { rssMiB: Math.round(rss / 1048576), heapMiB: Math.round(heapUsed / 1048576), ...runtime.snapshot(started), deployment, at: started,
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
    const [reports]=(await db.execute<{running:number;expired:number;replay:number}>(sql`SELECT
      count(*) FILTER(WHERE report_time IS NULL AND expires_at>now())::int AS running,
      count(*) FILTER(WHERE report_time IS NULL AND expires_at<=now())::int AS expired,
      count(*) FILTER(WHERE report_time IS NOT NULL AND expires_at>now())::int AS replay
      FROM preview_report_requests`)).rows;
    return { ...result, latency, jobs: rows, reports: reports ?? null };
  } catch {
    return { ...result, latency: null, jobs: null, reports: null };
  }
}
