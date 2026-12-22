import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { it, expect, vi, type Mock } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { CALIBRATION_DDL } from '../db/preview-calibration';
import { sharedReport } from './report-lease';
import type { AppDb } from '../db';
import type { SurveyInsights } from '../surveys/ai-insights.service';

async function withReportStore(run: (context: {
  pg: PGlite;
  call: (key: string, fn?: () => Promise<SurveyInsights>) => ReturnType<typeof sharedReport>;
  report: SurveyInsights;
  gen: Mock<() => Promise<SurveyInsights>>;
  usage: () => Promise<unknown>;
}) => Promise<void>) {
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
    await run({ pg, call, report, gen, usage });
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
    expect.soft((await pg.query("SELECT 1 FROM preview_report_requests WHERE request_key='older'")).rows).toEqual([]);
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
