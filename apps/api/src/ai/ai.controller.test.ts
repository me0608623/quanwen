import { describe, expect, it, vi } from 'vitest';
import type { Request } from 'express';
import { AiAnalyzeResponsesSchema } from './dto/analyze-responses.dto';
import { AiController } from './ai.controller';
import type { AnalyticsService } from '../analytics/analytics.service';
import type { AiUsageService } from '../common/ai-usage.service';
import type { ResponsesService } from '../responses/responses.service';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { ZaiClient } from '../ai-audit/zai.client';
import { clearInsightsCache } from '../surveys/analysis/insights-cache';
import { AiInsightsService, type SurveyInsights } from '../surveys/ai-insights.service';
import type { AiReportStoreService } from '../surveys/ai-report-store.service';
import type { SurveysService } from '../surveys/surveys.service';
import { AiPromptDedupeService } from '../common/ai-prompt-dedupe.service';

const SURVEY = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const USER = '11111111-1111-1111-1111-111111111111';
const QA = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const QB = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

function makeController() {
  const analytics = {
    getCrossTab: vi.fn().mockResolvedValue({ matrix: [[2]], cramersV: 0.5 }),
    getScaleReliability: vi.fn().mockResolvedValue({ cronbachAlpha: 0.82 }),
    getNps: vi.fn().mockResolvedValue({ nps: 42 }),
    getCorrelation: vi.fn().mockResolvedValue({ pearsonR: 0.7 }),
    getGroupComparison: vi.fn().mockResolvedValue({ test: { type: 't', p: 0.04 } }),
    getRegression: vi.fn().mockResolvedValue({ rSquared: 0.61 }),
    getSegmentation: vi.fn().mockResolvedValue({ totalRespondents: 9, segments: [] }),
  };
  const aiInsights = {
    interpretStatistics: vi.fn().mockResolvedValue({
      interpretation: 'AI 白話解讀',
      caveats: ['樣本限制'],
      generatedAt: '2026-06-09T00:00:00.000Z',
    }),
  };
  const usage = {
    incrementUsage: vi.fn().mockResolvedValue(undefined),
    incrementTokenUsage: vi.fn().mockResolvedValue(undefined),
  };
  const dedupe = new AiPromptDedupeService();
  const controller = new AiController(
    {} as SurveysService,
    {} as ResponsesService,
    aiInsights as unknown as AiInsightsService,
    usage as unknown as AiUsageService,
    {} as AiReportStoreService,
    analytics as unknown as AnalyticsService,
    dedupe,
  );
  return { controller, analytics, aiInsights, usage };
}

const req = {
  user: { id: USER } as AuthenticatedUser,
} as Request & { user: AuthenticatedUser };

const STUB_INSIGHTS: SurveyInsights = {
  reportType: 'simple',
  summary: 'test summary',
  keyFindings: ['finding'],
  concerns: [],
  recommendations: [],
  sampleSize: 10,
  generatedAt: '2026-06-09T00:00:00.000Z',
};

function makeAnalyzeController(overrides: {
  saveFn?: () => Promise<void>;
  incrementUsageFn?: () => Promise<void>;
  incrementTokenUsageFn?: () => Promise<void>;
} = {}) {
  const responses = {
    getSurveyStats: vi.fn().mockResolvedValue({ title: 'Test', totalResponses: 10, questionStats: [] }),
  };
  const aiInsights = {
    analyze: vi.fn().mockResolvedValue(STUB_INSIGHTS),
    interpretStatistics: vi.fn(),
  };
  const usage = {
    incrementUsage: vi.fn().mockImplementation(overrides.incrementUsageFn ?? (() => Promise.resolve())),
    incrementTokenUsage: vi.fn().mockImplementation(overrides.incrementTokenUsageFn ?? (() => Promise.resolve())),
    estimateTokens: vi.fn().mockReturnValue(100),
  };
  const reportStore = {
    save: vi.fn().mockImplementation(overrides.saveFn ?? (() => Promise.resolve())),
    getSaved: vi.fn(),
  };
  const dedupe = new AiPromptDedupeService();
  const controller = new AiController(
    {} as SurveysService,
    responses as unknown as ResponsesService,
    aiInsights as unknown as AiInsightsService,
    usage as unknown as AiUsageService,
    reportStore as unknown as AiReportStoreService,
    {} as AnalyticsService,
    dedupe,
  );
  return { controller, responses, aiInsights, usage, reportStore };
}

describe('AiController.analyzeResponses', () => {
  it('accepts only the free insight models and keeps report slots separate', async () => {
    const surveyId = '33333333-3333-4333-8333-333333333301';
    expect(AiAnalyzeResponsesSchema.safeParse({ surveyId, model: 'glm-4.7-flashx' }).success).toBe(false);
    const { controller, aiInsights, usage, reportStore } = makeAnalyzeController();
    for (const model of [undefined, 'glm-4.7-flash', 'glm-4.5-flash']) {
      const dto = AiAnalyzeResponsesSchema.parse({ surveyId, model });
      await controller.analyzeResponses(req, dto);
      await controller.getSavedReport(req, dto);
    }
    expect(aiInsights.analyze.mock.calls.map(args => args[2])).toEqual(['glm-4.7-flash', 'glm-4.5-flash']);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(2);
    expect(reportStore.save.mock.calls.map(args => args[1])).toEqual(['simple', 'simple:45']);
    expect(reportStore.getSaved.mock.calls.map(args => args[2])).toEqual(['simple', 'simple', 'simple:45']);
  });

  it('shares concurrent report generation through persistence but checks every caller', async () => {
    let finishSave!: () => void;
    const saving = new Promise<void>(resolve => { finishSave = resolve; });
    const { controller, responses, aiInsights, usage, reportStore } = makeAnalyzeController({ saveFn: () => saving });
    const dto = { surveyId: SURVEY, reportType: 'simple' as const };
    const first = controller.analyzeResponses(req, dto);
    const second = controller.analyzeResponses(req, { ...dto, model: 'glm-4.7-flash' });
    await vi.waitFor(() => expect(reportStore.save).toHaveBeenCalled());
    const third = controller.analyzeResponses(req, dto);
    responses.getSurveyStats.mockRejectedValueOnce(new Error('無權存取此問卷統計'));
    try {
      await expect(controller.analyzeResponses(req, dto)).rejects.toThrow('無權存取此問卷統計');
    } finally {
      finishSave();
    }
    const results = await Promise.all([first, second, third]);
    expect(responses.getSurveyStats).toHaveBeenCalledTimes(4);
    expect.soft(aiInsights.analyze).toHaveBeenCalledTimes(1);
    expect.soft(usage.incrementUsage).toHaveBeenCalledTimes(1);
    expect.soft(usage.incrementTokenUsage).toHaveBeenCalledTimes(1);
    expect.soft(reportStore.save).toHaveBeenCalledTimes(1);
    expect(results[0]).toMatchObject({ persisted: true });
    expect(results).toEqual([results[0], results[0], results[0]]);
  });

  it('releases concurrent report requests after a failed attempt so a retry can succeed', async () => {
    const { controller, aiInsights, usage, reportStore } = makeAnalyzeController();
    const run = () => controller.analyzeResponses(req, { surveyId: SURVEY, reportType: 'simple' });
    aiInsights.analyze.mockRejectedValueOnce(new Error('offline'));
    const results = await Promise.allSettled([run(), run()]);
    expect(results.map(r => r.status)).toEqual(['rejected', 'rejected']);
    expect(usage.incrementUsage).not.toHaveBeenCalled();
    expect(reportStore.save).not.toHaveBeenCalled();
    await expect(run()).resolves.toMatchObject({ persisted: true });
    expect(aiInsights.analyze).toHaveBeenCalledTimes(2);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(1);
  });

  it('separates concurrent report requests by model, report type and current statistics', async () => {
    const { controller, responses, aiInsights } = makeAnalyzeController();
    const dto = { surveyId: SURVEY, reportType: 'simple' as const };
    responses.getSurveyStats.mockResolvedValueOnce({ title: 'Test', totalResponses: 9, questionStats: [] });
    await Promise.all([
      controller.analyzeResponses(req, dto),
      controller.analyzeResponses(req, dto),
      controller.analyzeResponses(req, { ...dto, model: 'glm-4.5-flash' }),
      controller.analyzeResponses(req, { ...dto, reportType: 'detailed' }),
    ]);
    expect(aiInsights.analyze).toHaveBeenCalledTimes(4);
  });

  it('rechecks survey ownership before returning a recent report', async () => {
    const { controller, responses, aiInsights, usage, reportStore } = makeAnalyzeController();
    const dto = { surveyId: SURVEY, reportType: 'simple' as const };
    await controller.analyzeResponses(req, dto);
    responses.getSurveyStats.mockRejectedValueOnce(new Error('無權存取此問卷統計'));
    await expect(controller.analyzeResponses(req, dto)).rejects.toThrow('無權存取此問卷統計');
    expect(aiInsights.analyze).toHaveBeenCalledTimes(1);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(1);
    expect(reportStore.save).toHaveBeenCalledTimes(1);
  });

  it('refreshes recent reports when answers change without changing the respondent count', async () => {
    clearInsightsCache();
    const { controller, responses, aiInsights, usage, reportStore } = makeAnalyzeController();
    const chat = vi.fn().mockResolvedValueOnce('{"summary":"偏好紅茶"}').mockResolvedValueOnce('{"summary":"偏好綠茶"}');
    const service = new AiInsightsService({ chat } as never);
    aiInsights.analyze.mockImplementation(service.analyze.bind(service));
    const dto = { surveyId: SURVEY, reportType: 'detailed' as const };
    const stats = (red: number) => ({
      title: '飲品', totalResponses: 5, questionStats: [{
        questionId: QA, type: 'single_choice', title: '選擇', totalAnswers: 5,
        optionCounts: [{ label: '紅茶', count: red }, { label: '綠茶', count: 5 - red }],
      }],
    });
    responses.getSurveyStats.mockResolvedValueOnce(stats(4)).mockResolvedValue(stats(1));
    expect(await controller.analyzeResponses(req, dto)).toMatchObject({ summary: '偏好紅茶' });
    const updated = await controller.analyzeResponses(req, dto);
    expect(updated).toMatchObject({ summary: '偏好綠茶', persisted: true });
    expect(await controller.analyzeResponses(req, dto)).toEqual(updated);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(2);
    expect(usage.incrementTokenUsage).toHaveBeenCalledTimes(2);
    expect(reportStore.save).toHaveBeenCalledTimes(2);
    expect(reportStore.save).toHaveBeenLastCalledWith(SURVEY, 'detailed', expect.objectContaining({ summary: '偏好綠茶' }));

    responses.getSurveyStats.mockResolvedValueOnce({ ...stats(1), questionStats: [] });
    expect(await controller.analyzeResponses(req, dto)).toMatchObject({ fallbackReason: 'no_data', persisted: false });
    expect(chat).toHaveBeenCalledTimes(2);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(2);
    expect(reportStore.save).toHaveBeenCalledTimes(2);
    clearInsightsCache();
  });

  it('does not charge again when only excluded answers or individual arrival times change', async () => {
    const { controller, responses, aiInsights, usage } = makeAnalyzeController();
    const dto = { surveyId: SURVEY, reportType: 'simple' as const };
    for (const sample of ['10:15', '10:30']) {
      responses.getSurveyStats.mockResolvedValueOnce({
        title: '到店', totalResponses: 5, questionStats: [
          { questionId: QA, type: 'text', title: '檢核', totalAnswers: 1, excludeFromInsights: true, sampleTexts: [sample] },
          { questionId: QB, type: 'text', title: '抵達時刻', totalAnswers: 1, variant: 'time', sampleTexts: [sample] },
        ],
      });
      await controller.analyzeResponses(req, dto);
    }
    expect(usage.incrementUsage).toHaveBeenCalledTimes(1);
    expect(aiInsights.analyze).toHaveBeenCalledTimes(1);
  });

  it('records a switched report under its actual model, counts one operation and protects the primary slot', async () => {
    const { controller, aiInsights, usage, reportStore } = makeAnalyzeController();
    aiInsights.analyze.mockResolvedValue({ ...STUB_INSIGHTS, model: 'glm-4.5-flash', requestedModel: 'glm-4.7-flash' });
    const dto = { surveyId: SURVEY, reportType: 'simple' as const };
    const result = await controller.analyzeResponses(req, dto);
    await controller.analyzeResponses(req, dto);
    expect(result).toMatchObject({ model: 'glm-4.5-flash' });
    expect(reportStore.save.mock.calls.map(args => args[1])).toEqual(['simple:45']);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(1);
  });

  it.each(['{}', '{"summary":"  "}', '{"summary":{}}', 'invalid JSON'])(
    'preview retries unusable GLM output without spending free quota (%s)',
    async invalid => {
      clearInsightsCache();
      vi.stubEnv('QUANWEN_PREVIEW', '1');
      vi.stubEnv('ZAI_API_KEY', 'test-key');
      const reply = (content: string) => Response.json({
        choices: [{ message: { content }, finish_reason: 'stop' }],
      });
      const fetch = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(reply(invalid)) // primary
        .mockResolvedValueOnce(reply(invalid)) // backup also fails on the first operation
        .mockResolvedValueOnce(reply('{"summary":"通路偏好","keyFindings":["便利商店"]}'))
        .mockRejectedValue(new Error('unexpected extra request'));
      try {
        const { controller, responses, aiInsights, usage } = makeAnalyzeController();
        responses.getSurveyStats.mockResolvedValue({
          title: '通路偏好', totalResponses: 10, questionStats: [
            { questionId: QA, type: 'text', title: '購物地點', totalAnswers: 10, sampleTexts: ['便利商店'] },
          ],
        });
        const service = new AiInsightsService(new ZaiClient());
        aiInsights.analyze.mockImplementation(service.analyze.bind(service));
        const dto = { surveyId: SURVEY, reportType: 'simple' as const };
        const first = await controller.analyzeResponses(req, dto);
        expect.soft(first).toMatchObject({ fallbackReason: 'unavailable' });
        expect.soft(usage.incrementUsage).not.toHaveBeenCalled();
        expect.soft(usage.incrementTokenUsage).not.toHaveBeenCalled();
        const second = await controller.analyzeResponses(req, dto);
        expect.soft(second).toMatchObject({ summary: '通路偏好' });
        expect.soft(usage.incrementUsage).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model))
          .toEqual(['glm-4.7-flash', 'glm-4.5-flash', 'glm-4.7-flash']);
      } finally {
        fetch.mockRestore();
        vi.unstubAllEnvs();
        clearInsightsCache();
      }
    },
  );

  it.each([
    ['simple', 8, true], ['detailed', 4, false], ['detailed', 2, true],
  ] as const)('skips empty insight inputs and allows a later retry (%s, %i responses, excluded=%s)',
    async (reportType, totalResponses, excluded) => {
      clearInsightsCache();
      const { controller, responses, aiInsights, usage, reportStore } = makeAnalyzeController();
      const chat = vi.fn().mockResolvedValue('{"summary":"有效報告"}');
      const service = new AiInsightsService({ chat } as never);
      aiInsights.analyze.mockImplementation(service.analyze.bind(service));
      const dto = { surveyId: SURVEY, reportType };
      responses.getSurveyStats.mockResolvedValueOnce({
        title: '到店回饋', totalResponses, questionStats: [
          { questionId: QA, type: 'text', title: '姓名', totalAnswers: totalResponses },
          { questionId: QB, type: 'text', title: '作答', totalAnswers: excluded ? totalResponses : 0,
            excludeFromInsights: excluded, sampleTexts: excluded ? ['指定答案'] : [] },
        ],
      });
      const result = await controller.analyzeResponses(req, dto);
      expect.soft(chat).not.toHaveBeenCalled();
      expect.soft(usage.incrementUsage).not.toHaveBeenCalled();
      expect.soft(usage.incrementTokenUsage).not.toHaveBeenCalled();
      expect.soft(reportStore.save).not.toHaveBeenCalled();
      expect.soft(result).toMatchObject({
        fallbackReason: 'no_data', reportType, sampleSize: totalResponses, persisted: false, keyFindings: [],
      });
      expect.soft(JSON.stringify(result)).not.toMatch(/指定答案|AI 服務|恢復後/);

      responses.getSurveyStats.mockResolvedValueOnce({
        title: '到店回饋', totalResponses: 8, questionStats: [
          { questionId: QB, type: 'text', title: '作答', totalAnswers: 1, sampleTexts: ['環境安靜'] },
        ],
      });
      expect(await controller.analyzeResponses(req, dto)).toMatchObject({ persisted: true, summary: '有效報告' });
      expect(responses.getSurveyStats).toHaveBeenCalledTimes(2);
      expect(chat).toHaveBeenCalledTimes(1);
      expect(usage.incrementUsage).toHaveBeenCalledTimes(1);
      expect(reportStore.save).toHaveBeenCalledTimes(1);
      clearInsightsCache();
    });

  it.each([['low_sample', 2], ['unavailable', 0]] as const)(
    'handles %s without overwriting good reports during outages, charging or blocking retries',
    async (fallbackReason, expectedSaves) => {
      const { controller, aiInsights, usage, reportStore } = makeAnalyzeController();
      aiInsights.analyze.mockResolvedValue({ ...STUB_INSIGHTS, fallbackReason });
      const dto = { surveyId: SURVEY, reportType: 'simple' as const };
      await controller.analyzeResponses(req, dto);
      const result = await controller.analyzeResponses(req, dto);
      expect(result).toMatchObject({ persisted: expectedSaves > 0 });
      expect(reportStore.save).toHaveBeenCalledTimes(expectedSaves);
      expect(usage.incrementUsage).not.toHaveBeenCalled();
      expect(usage.incrementTokenUsage).not.toHaveBeenCalled();
    },
  );

  it('returns insights and generatedAt even when aiReportStore.save throws (issue #118 regression)', async () => {
    // Regression: with Promise.all, a save failure (e.g. DB schema drift) would
    // cause the whole request to fail with 500 even though insights were generated.
    // Fix: use Promise.allSettled — save is value-add, not gate-keeper.
    const { controller } = makeAnalyzeController({
      saveFn: () => Promise.reject(new Error('column daily_tokens_used does not exist')),
    });

    const result = await controller.analyzeResponses(req, {
      surveyId: SURVEY,
      reportType: 'simple',
    });

    expect(result).toMatchObject({
      summary: STUB_INSIGHTS.summary,
      reportType: 'simple',
      generatedAt: expect.any(String),
      persisted: false,
    });
  });

  it('returns insights when incrementTokenUsage throws (schema drift scenario)', async () => {
    const { controller } = makeAnalyzeController({
      incrementTokenUsageFn: () => Promise.reject(new Error('column daily_tokens_used does not exist')),
    });

    const result = await controller.analyzeResponses(req, {
      surveyId: SURVEY,
      reportType: 'detailed',
    });

    expect(result).toMatchObject({ summary: STUB_INSIGHTS.summary });
  });

  it('calls incrementUsage, incrementTokenUsage, and save on success', async () => {
    const { controller, usage, reportStore } = makeAnalyzeController();

    await controller.analyzeResponses(req, { surveyId: SURVEY, reportType: 'simple' });

    expect(usage.incrementUsage).toHaveBeenCalledWith(USER, 'analyze_responses');
    expect(usage.incrementTokenUsage).toHaveBeenCalled();
    expect(reportStore.save).toHaveBeenCalledWith(SURVEY, 'simple', expect.objectContaining({ summary: STUB_INSIGHTS.summary }));
  });
});

describe('AiController.interpretStatistics', () => {
  it('does not spend analysis quota for unavailable plain-language interpretation', async () => {
    const { controller, aiInsights, usage } = makeController();
    aiInsights.interpretStatistics.mockResolvedValueOnce({ unavailable: true, caveats: [] });
    const result = await controller.interpretStatistics(req, { surveyId: SURVEY, analysisType: 'nps', questionId: QA });
    expect(result.chargedFeature).toBeNull();
    expect(usage.incrementUsage).not.toHaveBeenCalled();
  });

  it('prepares cross-tab values server-side before AI interpretation and charges analyze quota', async () => {
    const { controller, analytics, aiInsights, usage } = makeController();

    const result = await controller.interpretStatistics(req, {
      surveyId: SURVEY,
      analysisType: 'cross_tab',
      questionA: QA,
      questionB: QB,
    });

    expect(analytics.getCrossTab).toHaveBeenCalledWith(SURVEY, USER, QA, QB);
    expect(aiInsights.interpretStatistics).toHaveBeenCalledWith(
      expect.stringContaining('交叉分析'),
      '問卷',
      { matrix: [[2]], cramersV: 0.5 },
    );
    expect(usage.incrementUsage).toHaveBeenCalledWith(USER, 'analyze_responses');
    expect(result).toMatchObject({
      analysisType: 'cross_tab',
      chargedFeature: 'analyze_responses',
      result: { matrix: [[2]], cramersV: 0.5 },
      interpretation: 'AI 白話解讀',
    });
  });

  it('supports all advanced analysis types through the same charged AI endpoint', async () => {
    const { controller, analytics, usage } = makeController();

    await controller.interpretStatistics(req, { surveyId: SURVEY, analysisType: 'scale_reliability' });
    await controller.interpretStatistics(req, { surveyId: SURVEY, analysisType: 'nps', questionId: QA });
    await controller.interpretStatistics(req, { surveyId: SURVEY, analysisType: 'correlation', questionA: QA, questionB: QB });
    await controller.interpretStatistics(req, {
      surveyId: SURVEY,
      analysisType: 'group_comparison',
      ratingQuestionId: QA,
      groupQuestionId: QB,
    });
    await controller.interpretStatistics(req, {
      surveyId: SURVEY,
      analysisType: 'regression',
      dependentId: QA,
      independentIds: [QB],
    });
    await controller.interpretStatistics(req, { surveyId: SURVEY, analysisType: 'segmentation', k: 4 });

    expect(analytics.getScaleReliability).toHaveBeenCalledWith(SURVEY, USER, undefined, undefined);
    expect(analytics.getNps).toHaveBeenCalledWith(SURVEY, USER, QA);
    expect(analytics.getCorrelation).toHaveBeenCalledWith(SURVEY, USER, QA, QB);
    expect(analytics.getGroupComparison).toHaveBeenCalledWith(SURVEY, USER, QA, QB);
    expect(analytics.getRegression).toHaveBeenCalledWith(SURVEY, USER, QA, [QB]);
    expect(analytics.getSegmentation).toHaveBeenCalledWith(SURVEY, USER, 4);
    expect(usage.incrementUsage).toHaveBeenCalledTimes(6);
  });
});
