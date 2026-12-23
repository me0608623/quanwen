import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { setTimeout as pause } from 'node:timers/promises';
import { AiUsageService } from '../common/ai-usage.service';
import type { AppDb } from '../db';
import type { Receipt } from './report-queue';
import type { SurveyInsights } from '../surveys/ai-insights.service';
import { redactPayload } from '../common/pii';
import { reportSlot } from './survey-models';
import { SurveyModelSchema, type SurveyModel } from './survey-models';

type Saved = SurveyInsights & { persisted: boolean };
const superseded = () => new ConflictException('已有更新的報告，請重新讀取。本次未扣除 AI 額度。');
const busy = () => new ServiceUnavailableException('報告正在處理，請稍後重新讀取。');
// No database connection is held while a provider is running. Keep only a
// digest and a pointer, and verify the current owner even when replaying.
export async function sharedReport(
  db: AppDb,
  key: string,
  owner: string,
  survey: string,
  model: SurveyModel,
  tokens: number,
  generate: () => Promise<SurveyInsights>,
  commit?: Receipt,
): Promise<Saved> {
  await db.execute(sql`DELETE FROM preview_report_requests WHERE request_key IN
    (SELECT request_key FROM preview_report_requests WHERE expires_at<=now() LIMIT 32)
    AND expires_at<=now()`);
  const deadline = Date.now() + 15000;
  let lease: string;
  // Keep the database clock's full precision to order generations across workers.
  let startedAt: string;
  for (let delay = 120; ; delay = Math.min(1500, delay * 2)) {
    const [claimed] = (
      await db.execute<{
        lease: string;
        started_at: string;
      }>(sql`INSERT INTO preview_report_requests(request_key,lease,expires_at)
      VALUES (${key},gen_random_uuid(),now()+interval '150 seconds')
      ON CONFLICT(request_key) DO UPDATE SET lease=excluded.lease,expires_at=excluded.expires_at,report_slot=NULL,report_time=NULL
      WHERE preview_report_requests.expires_at<=now() RETURNING lease,clock_timestamp()::text AS started_at`)
    ).rows;
    if (claimed) {
      lease = claimed.lease;
      startedAt = claimed.started_at;
      break;
    }
    const [hit] = (
      await db.execute<{
        payload: SurveyInsights | null;
        report_time: Date | string;
      }>(sql`SELECT a.payload,r.report_time
      FROM preview_report_requests r
      JOIN surveys s ON s.id=${survey} AND s.surveyor_id=${owner}
      LEFT JOIN survey_ai_reports a ON a.survey_id=s.id AND a.report_type=r.report_slot AND a.generated_at=r.report_time
      WHERE r.request_key=${key} AND r.expires_at>now() AND r.report_time IS NOT NULL`)
    ).rows;
    if (hit) {
      // A completed request whose slot has changed will never finish a second time.
      if (!hit.payload) throw superseded();
      return {
        ...redactPayload(hit.payload),
        generatedAt: new Date(hit.report_time).toISOString(),
        persisted: true,
      };
    }
    if (Date.now() >= deadline) throw busy();
    await pause(delay);
  }
  const release = () =>
    db.execute(
      sql`DELETE FROM preview_report_requests WHERE request_key=${key} AND lease=${lease} AND report_time IS NULL`,
    );
  try {
    const report = await generate();
    if (report.fallbackReason && report.fallbackReason !== 'low_sample') {
      await release();
      return { ...report, persisted: false };
    }
    const slot = reportSlot(report.reportType, SurveyModelSchema.safeParse(report.model).data ?? model);
    return await db.transaction(async (tx) => {
      // Serialize the final budget check for different survey/report keys.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw.report'),hashtext(${owner}))`);
      if (
        !(
          await tx.execute(sql`SELECT 1 FROM preview_report_requests WHERE request_key=${key} AND lease=${lease}
        AND expires_at>clock_timestamp() AND report_time IS NULL FOR UPDATE`)
        ).rows.length
      )
        throw busy();
      if (
        !(await tx.execute(sql`SELECT 1 FROM surveys WHERE id=${survey} AND surveyor_id=${owner} FOR SHARE`))
          .rows.length
      )
        throw new ForbiddenException();
      if (!report.fallbackReason) {
        const usage = new AiUsageService(tx);
        if (
          !(await usage.checkQuota(owner, 'analyze_responses')).allowed ||
          !(await usage.checkTokenBudget(owner, tokens)).allowed
        )
          throw new ForbiddenException('今日 AI 分析額度已用完');
        await usage.incrementUsage(owner, 'analyze_responses');
        await usage.incrementTokenUsage(owner, tokens);
      }
      // A slower generation must not replace a newer one in the same report slot.
      const payload = redactPayload({ ...report, generatedAt: new Date(startedAt).toISOString() });
      // Archive the previous version atomically, including the first pre-upgrade report.
      const [prior] = (await tx.execute<{ id: string; payload: SurveyInsights; stamp: string }>(
        sql`SELECT id, payload, generated_at::text AS stamp FROM survey_ai_reports
           WHERE survey_id=${survey} AND report_type=${slot} FOR UPDATE`)).rows;
      if (prior) await tx.execute(sql`INSERT INTO preview_report_history(parent, generated_at, payload)
        VALUES (${prior.id},${prior.stamp}::timestamptz,${JSON.stringify(redactPayload(prior.payload))}::jsonb)`);
      const [saved] = (
        await tx.execute<{ generated_at: Date | string }>(sql`WITH result AS (
        INSERT INTO survey_ai_reports(survey_id,report_type,payload,generated_at)
        VALUES (${survey},${slot},${JSON.stringify(payload)}::jsonb,${startedAt}::timestamptz)
        ON CONFLICT (survey_id,report_type) DO UPDATE SET payload=excluded.payload,generated_at=excluded.generated_at
        WHERE survey_ai_reports.generated_at < excluded.generated_at
        RETURNING generated_at)
        UPDATE preview_report_requests SET report_slot=${slot},report_time=result.generated_at,
          expires_at=clock_timestamp()+interval '60 seconds'
        FROM result WHERE request_key=${key} AND lease=${lease} RETURNING result.generated_at`)
      ).rows;
      // Throw inside the transaction so a superseded report consumes no quota.
      if (!saved) throw superseded();
      const result = { ...payload, generatedAt: new Date(saved.generated_at).toISOString(), persisted: true };
      await commit?.(tx,result);
      return result;
    });
  } catch (error) {
    await release().catch(() => undefined);
    throw error;
  }
}
