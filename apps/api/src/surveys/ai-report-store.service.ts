import { redactPayload } from '../common/pii';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb } from '../db';
import { surveyAiReports, surveys } from '../db/schema';

/**
 * AI 分析報告持久化(survey_ai_reports)。
 *
 * 報告生成成本高(LLM token + 每日額度),成功生成後 upsert 落 DB;
 * 前端進統計頁先讀已保存報告(不耗額度),「重新生成」才打 LLM 覆寫。
 */
@Injectable()
export class AiReportStoreService {
  constructor(@Inject(DB) private readonly db: AppDb) {}

  /** 讀取已保存報告;僅問卷擁有者可讀,否則(或未生成過)回 null */
  async getSaved(
    userId: string,
    surveyId: string,
    reportType: string,
  ): Promise<{ payload: unknown; generatedAt: Date } | null> {
    const [row] = await this.db
      .select({
        payload: surveyAiReports.payload,
        generatedAt: surveyAiReports.generatedAt,
      })
      .from(surveyAiReports)
      .innerJoin(surveys, eq(surveys.id, surveyAiReports.surveyId))
      .where(
        and(
          eq(surveyAiReports.surveyId, surveyId),
          eq(surveyAiReports.reportType, reportType),
          eq(surveys.surveyorId, userId),
        ),
      )
      .limit(1);
    return row ? { ...row, payload: redactPayload(row.payload) } : null;
  }

  async versions(owner: string, survey: string, slot: string, page: number) {
    const rows = (
      await this.db.execute<{ id: string; generated_at: Date; payload: Record<string, unknown> }>(
        sql`WITH current_report AS (
        SELECT a.id,a.generated_at,a.payload FROM survey_ai_reports a
        JOIN surveys s ON s.id=a.survey_id WHERE s.id=${survey} AND s.surveyor_id=${owner}
          AND a.report_type=${slot}
      )
      SELECT * FROM current_report
      UNION ALL SELECT h.id,h.generated_at,h.payload FROM preview_report_history h
        JOIN current_report a ON h.parent=a.id
      ORDER BY generated_at DESC, id LIMIT 6 OFFSET ${page * 5}`,
      )
    ).rows;
    return {
      more: rows.length > 5,
      items: rows.slice(0, 5).map((row) => ({
        id: row.id,
        report: { ...redactPayload(row.payload), generatedAt: new Date(row.generated_at).toISOString() },
      })),
    };
  }

  /** upsert:同 survey + reportType 覆寫,並更新 generatedAt */
  async save(surveyId: string, reportType: string, payload: unknown): Promise<void> {
    payload = redactPayload(payload);
    await this.db
      .insert(surveyAiReports)
      .values({ surveyId, reportType, payload })
      .onConflictDoUpdate({
        target: [surveyAiReports.surveyId, surveyAiReports.reportType],
        set: { payload, generatedAt: new Date() },
      });
  }
}
