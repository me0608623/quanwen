import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { it, expect, vi, type Mock } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { CALIBRATION_DDL } from '../db/preview-calibration';
import { AiPromptDedupeService } from '../common/ai-prompt-dedupe.service';
import { AiController } from './ai.controller';
import { AiReportStoreService } from '../surveys/ai-report-store.service';
import { sharedReport } from './report-lease';
import type { AppDb } from '../db';
import type { SurveyInsights } from '../surveys/ai-insights.service';

async function withReportStore(
  run: (context: {
    pg: PGlite;
    owner: string;
    survey: string;
    call: (key: string, fn?: () => Promise<SurveyInsights>) => ReturnType<typeof sharedReport>;
    report: SurveyInsights;
    gen: Mock<() => Promise<SurveyInsights>>;
    usage: () => Promise<unknown>;
  }) => Promise<void>,
) {
  const pg = new PGlite();
  try {
    await pg.exec(FULL_SCHEMA_DDL + CALIBRATION_DDL);
    const [{ id: owner }] = (
      await pg.query<{ id: string }>(
        "INSERT INTO users(role,email,display_name) VALUES('surveyor','q@local.test','test') RETURNING id",
      )
    ).rows;
    const [{ id: survey }] = (
      await pg.query<{ id: string }>(
        "INSERT INTO surveys(surveyor_id,title,target_count,reward_points) VALUES($1,'test',10,0) RETURNING id",
        [owner],
      )
    ).rows;
    const report: SurveyInsights = {
      reportType: 'simple',
      summary: '摘要',
      keyFindings: [],
      concerns: [],
      recommendations: [],
      sampleSize: 5,
      generatedAt: new Date().toISOString(),
    };
    const gen = vi.fn(async () => report);
    const call = (key: string, fn: () => Promise<SurveyInsights> = gen) =>
      sharedReport(drizzle(pg) as unknown as AppDb, key, owner, survey, 'glm-4.7-flash', 450, fn);
    const usage = async () =>
      (await pg.query('SELECT analyze_responses_count AS n,daily_tokens_used AS tokens FROM daily_usage'))
        .rows;
    await run({ pg, owner, survey, call, report, gen, usage });
  } finally {
    await pg.close();
  }
}

it('deduplicates cross-worker reports, rolls back failures and serializes the last credit', async () => {
  await withReportStore(async ({ pg, call, report, gen, usage }) => {
    const results = await Promise.all([call('a'), call('a')]);
    expect(results[0]).toEqual(results[1]);
    expect(gen).toHaveBeenCalledTimes(1);
    expect(await usage()).toEqual([{ n: 1, tokens: 450 }]);
    await call('down', async () => ({ ...report, fallbackReason: 'unavailable' }));
    await pg.exec(
      "ALTER TABLE survey_ai_reports ADD CONSTRAINT fail_save CHECK(report_type<>'simple') NOT VALID",
    );
    await expect(call('bad')).rejects.toThrow();
    expect(await usage()).toEqual([{ n: 1, tokens: 450 }]);
    await pg.exec('ALTER TABLE survey_ai_reports DROP CONSTRAINT fail_save');
    await call('bad');
    const rest = await Promise.allSettled([call('c'), call('d')]);
    expect(rest.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await usage()).toEqual([{ n: 3, tokens: 1350 }]);
  });
}, 90000);

it('keeps the newer snapshot when an older generation finishes last without charging for the stale write', async () => {
  await withReportStore(async ({ call, report, pg, usage }) => {
    const latest = vi.fn(async () => ({ ...report, summary: '最新統計', sampleSize: 8 }));
    const older = call('older', async () => {
      await call('latest', latest);
      return { ...report, summary: '較早統計', sampleSize: 5 };
    });
    await expect.soft(older).rejects.toMatchObject({ status: 409 });
    const stored = await pg.query("SELECT payload FROM survey_ai_reports WHERE report_type='simple'");
    expect.soft(stored.rows).toMatchObject([{ payload: { summary: '最新統計', sampleSize: 8 } }]);
    expect.soft(await usage()).toEqual([{ n: 1, tokens: 450 }]);
    expect
      .soft((await pg.query("SELECT 1 FROM preview_report_requests WHERE request_key='older'")).rows)
      .toEqual([]);
    expect(await call('latest', latest)).toMatchObject({ persisted: true, summary: '最新統計' });
    expect(latest).toHaveBeenCalledTimes(1);

    // An older request for another report type still has its own slot.
    const detailed = await call('detail', async () => {
      await call('new-simple', async () => ({ ...report, summary: '另一批統計' }));
      return { ...report, reportType: 'detailed' };
    });
    expect(detailed.persisted).toBe(true);
    expect(await usage()).toEqual([{ n: 3, tokens: 1350 }]);
  });
}, 90000);

it('rejects superseded report retries on both the original and a fresh worker', async () => {
  await withReportStore(async ({ pg, owner, survey, call, report, gen, usage }) => {
    const responses = {
      getSurveyStats: vi.fn().mockResolvedValue({
        title: '問卷',
        totalResponses: 5,
        questionStats: [
          { questionId: 'q', type: 'rating', title: '評分', totalAnswers: 5, averageRating: 3 },
        ],
      }),
    };
    const worker = () =>
      new AiController(
        {} as never,
        responses as never,
        { analyze: gen } as never,
        {} as never,
        {} as never,
        {} as never,
        new AiPromptDedupeService(),
        drizzle(pg) as unknown as AppDb,
      );
    const request = (api: AiController) =>
      api.analyzeResponses({ user: { id: owner } } as never, { surveyId: survey, reportType: 'simple' });
    vi.stubEnv('USE_PG_MEM', 'true');
    try {
      const original = worker();
      const first = await request(original);
      expect(await request(worker())).toEqual(first);
      const latest = await call('newer', async () => ({ ...report, summary: '新版報告', sampleSize: 8 }));
      await expect.soft(request(original)).rejects.toMatchObject({ status: 409 });
      await expect.soft(request(worker())).rejects.toMatchObject({ status: 409 });
      expect(await call('newer')).toEqual(latest);
      expect(gen).toHaveBeenCalledTimes(1);
      expect(await usage()).toEqual([{ n: 2, tokens: expect.any(Number) }]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
}, 90000);

it('retains the older redacted report across restarts and protects ownership, slots and quota', async () => {
  await withReportStore(async ({ pg, owner, survey, call, report, usage }) => {
    const read = () => new AiReportStoreService(drizzle(pg) as unknown as AppDb);
    await call('v1', async () => ({ ...report, summary: '第一版 qa.person@example.com' }));
    await call('v2', async () => ({ ...report, summary: '第二版' }));
    await call('v2');
    await call('failed', async () => ({ ...report, fallbackReason: 'unavailable' }));
    const list = await read().versions(owner, survey, 'simple', 0);
    expect(list.items).toHaveLength(2);
    expect(list.items[0].report).toMatchObject({ summary: '第二版' });
    expect(list.items[1].report).toMatchObject({ summary: expect.stringContaining('第一版') });
    expect(JSON.stringify(list)).not.toContain('qa.person');
    expect((await read().versions(owner, survey, 'simple:45', 0)).items).toHaveLength(0);
    expect((await read().versions(survey, survey, 'simple', 0)).items).toHaveLength(0);
    expect(await usage()).toEqual([{ n: 2, tokens: 900 }]);
    await pg.query('DELETE FROM surveys WHERE id=$1', [survey]);
    expect((await pg.query('SELECT id FROM preview_report_history')).rows).toHaveLength(0);
  });
}, 90000);

import {ReportQueue} from './report-queue';
import {AiUsageService} from '../common/ai-usage.service';

it('resumes a preview report without the tab, commits one charge and one notification, and isolates users', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  try {
    await withReportStore(async ({ pg, owner, survey, gen, usage }) => {
      const db = drizzle(pg) as unknown as AppDb;
      const stats = { title: '不寫入排程的標題', totalResponses: 5, questionStats: [] };
      const worker = () => {
        const jobs = new ReportQueue(db);
        const api = new AiController(
          {} as never,
          { getSurveyStats: async () => stats } as never,
          { analyze: gen } as never,
          new AiUsageService(db),
          {} as never,
          {} as never,
          new AiPromptDedupeService(),
          db,
          jobs,
        );
        return { jobs, api };
      };
      const { api, jobs } = worker();
      const submit = () =>
        api.analyzeResponses(
          { user: { id: owner } } as never,
          { surveyId: survey, reportType: 'simple' },
          '1',
        ) as Promise<{ job: string }>;
      const [first, second] = await Promise.all([submit(), submit()]);
      expect(second).toEqual(first);
      expect(gen).not.toHaveBeenCalled();
      expect(JSON.stringify((await pg.query('SELECT input FROM preview_ai_jobs')).rows)).not.toContain(
        stats.title,
      );
      await expect(jobs.status(survey, { id: first.job })).rejects.toThrow();
      await pg.exec("UPDATE preview_ai_jobs SET state='running', attempt=1, due=now()-interval '5 minutes'");
      const fresh = worker();
      await Promise.all([fresh.jobs.tick(), jobs.tick()]);
      expect(await jobs.status(owner, { id: first.job })).toMatchObject({
        state: 'done',
        attempt: 2,
        result: { persisted: true },
      });
      expect(await jobs.status(owner, { kind: 'survey', subject: survey })).toMatchObject({
        state: 'done',
        result: null,
      });
      expect(await submit()).toEqual(first);
      expect(gen).toHaveBeenCalledTimes(1);
      expect(await usage()).toEqual([{ n: 1, tokens: expect.any(Number) }]);
      expect(
        (await pg.query("SELECT id FROM notifications WHERE metadata->>'kind'='report_job'")).rows,
      ).toHaveLength(1);
      stats.totalResponses = 6;
      const changed = await submit();
      stats.totalResponses = 7;
      await fresh.jobs.tick();
      expect(await jobs.status(owner, { id: changed.job })).toMatchObject({ state: 'failed' });
      expect(gen).toHaveBeenCalledTimes(1);
    });
  } finally {
    vi.unstubAllEnvs();
  }
}, 90000);

it('rolls back a charge if the background receipt fails, then retries once and exposes a local summary', async () => {
  vi.stubEnv('USE_PG_MEM', 'true');
  try {
    await withReportStore(async ({ pg, owner, survey, gen, usage, report }) => {
      const db = drizzle(pg) as unknown as AppDb;
      const jobs = new ReportQueue(db);
      const { job } = await jobs.submit(owner, 'survey', survey, {});
      jobs.register('survey', (_, commit) =>
        sharedReport(db, 'job', owner, survey, 'glm-4.7-flash', 123, gen, commit),
      );
      await pg.exec("ALTER TABLE notifications ADD CONSTRAINT break_notify CHECK (type <> 'system')");
      await jobs.tick();
      expect(await usage()).toEqual([]);
      expect((await pg.query('SELECT id FROM survey_ai_reports')).rows).toHaveLength(0);
      expect(await jobs.status(owner, { id: job })).toMatchObject({ state: 'retry' });
      await pg.exec(
        'ALTER TABLE notifications DROP CONSTRAINT break_notify; UPDATE preview_ai_jobs SET due=now()',
      );
      jobs.register('survey', async () => ({ ...report, fallbackReason: 'unavailable' }));
      await jobs.tick();
      expect(await jobs.status(owner, { id: job })).toMatchObject({ state: 'done', local: true, attempt: 2 });
      expect(await jobs.tick()).toBe(false);
      expect(await usage()).toEqual([]);
    });
  } finally {
    vi.unstubAllEnvs();
  }
}, 90000);
