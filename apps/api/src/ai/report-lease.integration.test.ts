import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { it, expect, vi } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { CALIBRATION_DDL } from '../db/preview-calibration';
import { sharedReport } from './report-lease';
import type { AppDb } from '../db';
import type { SurveyInsights } from '../surveys/ai-insights.service';

it('deduplicates cross-worker reports, rolls back failures and serializes the last credit', async () => {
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
  } finally {
    await pg.close();
  }
}, 90000);
