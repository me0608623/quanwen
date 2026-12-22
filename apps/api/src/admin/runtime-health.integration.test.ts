import { CALIBRATION_METADATA_DDL as CALIBRATION_DDL } from '../db/preview-calibration';
import { expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { RuntimeSignals } from '../common/runtime-signals';
import { WorkQueue, WORK_QUEUE_DDL } from '../db/work-queue';
import type { AppDb } from '../db';
import { runtimeHealth, checkAfterBoot, observePreviewBuild } from './runtime-health';

it('bounds the window and stores no raw model identifiers', () => {
  const signals = new RuntimeSignals();
  for (let i = 1; i <= 100; i++) signals.response(i, i < 99 ? 200 : 503, 100);
  signals.attempt('private', 'limited', false, 100);
  signals.attempt('glm-4.5-flash', 'ok', true, 100);
  expect(signals.snapshot(101)).toMatchObject({p95:95, errors:2, limited:1, failures:1, rescued:1});
  expect(JSON.stringify(signals.snapshot(101))).not.toContain('private');
  expect(signals.snapshot(900100)).toMatchObject({requests:0,p95:null,attempts:0});
});

it('releases only expired work, fences the old worker and checks the matching web build', async () => {
  vi.stubEnv('USE_PG_MEM','true');
  const pg = new PGlite();
  try {
    await pg.exec(WORK_QUEUE_DDL + 'CREATE TABLE users(id uuid PRIMARY KEY);' + CALIBRATION_DDL + `
      INSERT INTO preview_report_requests (request_key,lease,expires_at,report_time)
        VALUES ('r',gen_random_uuid(),now()+interval '1 minute',null),
          ('x',gen_random_uuid(),now()-interval '1 minute',null),
          ('p',gen_random_uuid(),now()+interval '1 minute',now());
      CREATE TABLE surveys(id uuid); CREATE TABLE survey_responses(status text); CREATE TABLE fill_drafts(revision uuid); CREATE TABLE task_recommendations(started_at timestamptz);
      INSERT INTO recovery_jobs(kind,ref,state) VALUES('audit','locked','manual');`);
    const db = drizzle(pg) as unknown as AppDb;
    const queue = new WorkQueue(db);
    await queue.enqueue(db, 'reward','one');
    const abandoned = (await queue.claim('reward'))!;
    expect(await queue.releaseExpired()).toBe(0);
    await pg.exec("UPDATE recovery_jobs SET due_at=now()-interval '1 second' WHERE kind='reward'");
    expect(await queue.releaseExpired()).toBe(1);
    const active = (await queue.claim('reward'))!;
    await queue.finish(abandoned,'stale');
    await queue.finish(active,'recovered');
    const state = await runtimeHealth(db);
    expect(state.reports).toEqual({running:1,expired:1,replay:1});
    expect(state.jobs).toContainEqual(expect.objectContaining({kind:'reward',recovered:1}));
    expect(state.jobs).toContainEqual(expect.objectContaining({kind:'audit',manual:1}));
    vi.stubEnv('QUANWEN_PREVIEW','1');
    vi.stubEnv('RENDER_SERVICE_ID','srv-dcigej4ipgvc7391fb30');
    vi.stubEnv('RENDER_GIT_BRANCH','codex/repair-local-surveys');
    vi.stubEnv('QW_TEST_PROJECT_REF','ocjpoevqxedjglxarteh');
    vi.stubEnv('RENDER_GIT_COMMIT','a'.repeat(40));
    const url = 'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app';
    checkAfterBoot(db);
    await vi.waitFor(async()=>expect((await runtimeHealth(db)).deployment.state).toBe('waiting'));
    observePreviewBuild('https://other.example','a'.repeat(40));
    expect((await runtimeHealth(db)).deployment.state).toBe('waiting');
    observePreviewBuild(url,'b'.repeat(40));
    expect((await runtimeHealth(db)).deployment.state).toBe('mismatch');
    observePreviewBuild(url,'a'.repeat(40));
    expect((await runtimeHealth(db)).deployment.state).toBe('ok');
    await pg.exec('DROP TABLE recovery_jobs');
    expect((await runtimeHealth(db)).jobs).toBeNull();
  } finally { await pg.close(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
});

it('recovers after an extended database outage but waits for a matching proxy revision', async () => {
  vi.useFakeTimers();
  try {
    vi.stubEnv('USE_PG_MEM','true');
    vi.stubEnv('QUANWEN_PREVIEW','1');
    vi.stubEnv('RENDER_SERVICE_ID','srv-dcigej4ipgvc7391fb30');
    vi.stubEnv('RENDER_GIT_BRANCH','codex/repair-local-surveys');
    vi.stubEnv('QW_TEST_PROJECT_REF','ocjpoevqxedjglxarteh');
    vi.stubEnv('RENDER_GIT_COMMIT','a'.repeat(40));
    const url = 'https://quanwen-git-codex-repair-local-surveys-409500476s-projects.vercel.app';
    const execute = vi.fn().mockRejectedValue(new Error('unavailable'));
    const db = {execute} as unknown as AppDb;
    checkAfterBoot(db);
    await vi.advanceTimersByTimeAsync(225000);
    expect(execute).toHaveBeenCalledTimes(6);
    observePreviewBuild(url,'b'.repeat(40));
    expect((await runtimeHealth(db)).deployment.state).toBe('error');
    execute.mockResolvedValue({rows:[]});
    await vi.advanceTimersByTimeAsync(300000);
    expect((await runtimeHealth(db)).deployment).toMatchObject({state:'mismatch',tries:7});
    observePreviewBuild(url,'a'.repeat(40));
    expect((await runtimeHealth(db)).deployment.state).toBe('ok');
  } finally { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); }
});
