import { withModelFallback } from '../ai/model-fallback';
import { redactPayload } from '../common/pii';
import { Injectable, Logger, Inject, ServiceUnavailableException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DB } from '../db';
import type { AppDb } from '../db';
import { surveys, surveyQuestions, questionOptions } from '../db/schema';
import { reviewModel } from '../ai/survey-models';
import { reviewQuestion, REVIEW_FORMAT_HINT } from './review-question';
import { redactPii } from '../surveys/analysis/anonymizer';
import { ZaiClient } from './zai.client';
import { NotificationsService } from '../notifications/notifications.service';

export interface AuditResult {
  model?: string;
  requestedModel?: string;
  score: number;         // 0-100
  passed: boolean;       // score >= 60
  issues: string[];      // 問題列表
  suggestion: string;    // 改進建議
}

const AUDIT_SYSTEM_PROMPT = `你是問卷品質審核員。請評估問卷的品質，回傳 JSON 格式：
{
  "score": <0-100 整數>,
  "passed": <true 表示通過（score>=60），false 表示不通過>,
  "issues": ["問題1", "問題2"],
  "suggestion": "改進建議"
}

評分維度（各 25 分）：
1. 題目清晰度：題目文字是否明確、無歧義
2. 題型多樣性：是否合理使用不同題型（單選/多選/文字/評分）
3. 中立性：是否避免引導性、誘導性或歧視性題目
4. 整體連貫性：題目是否與問卷主題一致、邏輯通順

注意：
- 題目數量 1-2 題：扣 10 分
- 有明顯個資蒐集意圖且無說明：扣 20 分
- 含政治煽動、色情、仇恨言論：直接 0 分
- 只回傳 JSON，不要其他文字`;

@Injectable()
export class AiAuditService {
  private readonly logger = new Logger(AiAuditService.name);

  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly zai: ZaiClient,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * 純 LLM 評分（不寫 DB、不發通知），供 admin 諮詢用。
   * 不限定 survey status，任何狀態都能審。
   */
  async evaluateSurvey(surveyId: string, advisory = false): Promise<AuditResult> {
    const surveyRows = await this.db
      .select()
      .from(surveys)
      .where(eq(surveys.id, surveyId))
      .limit(1);

    const survey = surveyRows[0];
    if (!survey) {
      throw new Error(`Survey ${surveyId} not found`);
    }

    const questions = await this.db
      .select()
      .from(surveyQuestions)
      .where(eq(surveyQuestions.surveyId, surveyId))
      .orderBy(surveyQuestions.sortOrder);

    const qIds = questions.map((q) => q.id);
    const options =
      qIds.length > 0
        ? await this.db
            .select()
            .from(questionOptions)
            .where(
              qIds.length === 1
                ? eq(questionOptions.questionId, qIds[0])
                : inArray(questionOptions.questionId, qIds),
            )
        : [];

    const surveyText = buildSurveyText(survey, questions, options);

    try {
      const selected = advisory && survey.status === 'published'
        ? reviewModel(survey, this.zai.auditModel) : this.zai.auditModel;
      const { value, ...source } = await withModelFallback(this.zai, selected, options =>
        this.zai.jsonChat<AuditResult>(AUDIT_SYSTEM_PROMPT, redactPii(surveyText), {
          ...options, temperature: 0.1, promptKey: 'survey-quality',
        }));
      if (!Number.isFinite(value.score) || value.score < 0 || value.score > 100 ||
          !Array.isArray(value.issues) || !value.issues.every(issue => typeof issue === 'string') ||
          typeof value.suggestion !== 'string' || typeof value.passed !== 'boolean') {
        throw new Error('Invalid survey quality result');
      }
      return redactPayload({ score: value.score, passed: value.passed, issues: value.issues,
        suggestion: value.suggestion, ...source });
    } catch {
      this.logger.error(`問卷 ${surveyId} AI 評分失敗`);
      throw new ServiceUnavailableException('AI 品質掃描暫時無法使用，請稍後重試');
    }
  }

  /**
   * 非同步問卷品質掃描（fire-and-forget，呼叫後立即回傳）
   *
   * 2026-06-06 改版：發布即上架（publish 直接設 published），本方法降級為 advisory：
   * - status === 'published'（新流程）：只記錄 aiScore + 低分時通知建立者改善，不改狀態。
   * - status === 'pending_review'（舊資料相容）：維持原自動 published / rejected 行為。
   */
  async auditSurveyAsync(surveyId: string): Promise<void> {
    const surveyRows = await this.db
      .select()
      .from(surveys)
      .where(eq(surveys.id, surveyId))
      .limit(1);

    const survey = surveyRows[0];
    if (!survey || (survey.status !== 'pending_review' && survey.status !== 'published')) return;

    let result: AuditResult;
    try {
      result = await this.evaluateSurvey(surveyId, survey.status === 'published');
    } catch (err) {
      // Provider failures are not a quality decision. Keep the current review state.
      this.logger.warn(`問卷 ${surveyId} AI 品質掃描未完成，保留原狀態`);
      return;
    }

    const now = new Date();

    if (survey.status === 'published') {
      // Advisory 模式：落分數 + 建議文字（aiRejectReason 欄位在新流程語意 = AI 品質建議，
      // 因為發布即上架後不再有 AI 自動退件），不動上架狀態
      const adviceParts = [...result.issues];
      if (result.suggestion) adviceParts.push(`建議：${result.suggestion}`);
      if (result.requestedModel) adviceParts.push('本次品質掃描已從 GLM-4.7-Flash 自動切換至免費 GLM-4.5-Flash');
      const adviceText = adviceParts.length > 0 ? adviceParts.join('；') : null;

      await this.db
        .update(surveys)
        .set({ aiScore: result.score, aiRejectReason: adviceText, updatedAt: now })
        .where(eq(surveys.id, surveyId));

      if (!result.passed) {
        const issuesText = result.issues.join('；') || '不符合品質標準';
        await this.notifications.create({
          userId: survey.surveyorId,
          type: 'system',
          title: `問卷「${redactPii(survey.title)}」AI 品質提醒`,
          body: `AI 品質評分 ${result.score} 分（偏低）。問卷仍維持上架，但建議改善：${issuesText}。${result.suggestion ? `建議：${result.suggestion}` : ''}`,
          metadata: { surveyId, aiScore: result.score, advisory: true },
        });
        this.logger.warn(`問卷 ${surveyId} 品質掃描偏低（score: ${result.score}），已通知建立者（不影響上架）`);
      } else {
        this.logger.log(`問卷 ${surveyId} 品質掃描完成（score: ${result.score}）`);
      }
      return;
    }

    // ── 以下為 pending_review 舊資料相容路徑（自動 published / rejected）──
    const pending = and(eq(surveys.id,surveyId), eq(surveys.status,'pending_review'));
    // Legacy paid and coupon submissions need the same funding checks on admin approval.
    if (result.passed && (survey.isBrandSurvey || survey.rewardPoints > 0)) {
      await this.db.update(surveys).set({ aiScore: result.score, updatedAt: now }).where(pending);
      return;
    }
    const newStatus = result.passed ? 'published' : 'rejected';
    const rejectReason = result.passed ? null : (result.issues.join('；') || '不符合品質標準');

    const [changed] = await this.db
      .update(surveys)
      .set({
        status: newStatus,
        aiScore: result.score,
        aiRejectReason: rejectReason,
        publishedAt: result.passed ? now : null,
        updatedAt: now,
      })
      .where(pending).returning({id:surveys.id});
    if (!changed) return;

    // 通知問券方
    await this.notifications.create({
      userId: survey.surveyorId,
      type: result.passed ? 'survey_approved' : 'survey_rejected',
      title: result.passed
        ? `問卷「${redactPii(survey.title)}」已審核通過`
        : `問卷「${redactPii(survey.title)}」審核未通過`,
      body: result.passed
        ? `AI 品質評分 ${result.score} 分，問卷已上架，受試者現在可填答。`
        : `原因：${rejectReason}。${result.suggestion ? `建議：${result.suggestion}` : ''}`,
      metadata: { surveyId, aiScore: result.score },
    });

    this.logger.log(
      `問卷 ${surveyId} 審核完成 → ${newStatus}（score: ${result.score}）`,
    );
  }
}

// ─── 組合問卷文字（送給 AI 審核）────────────────────────────────────────────

function buildSurveyText(
  survey: { title: string; description: string | null },
  questions: { id: string; type: string; title: string; config: unknown }[],
  options: { questionId: string; label: string }[],
): string {
  const lines: string[] = [
    `標題：${survey.title}`,
    survey.description ? `說明：${survey.description}` : '',
    '',
    `題目數量：${questions.length}`,
    '',
  ];

  lines.push(REVIEW_FORMAT_HINT);
  questions.forEach((q, i) => {
    const choices = options.filter(o => o.questionId === q.id);
    lines.push(JSON.stringify(reviewQuestion(q, choices, i + 1)));
  });

  return lines.filter((l) => l !== undefined).join('\n');
}
