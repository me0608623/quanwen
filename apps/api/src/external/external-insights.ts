import { ConflictException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ZaiClient } from '../ai-audit/zai.client';
import { routeFree } from '../ai/model-fallback';
import { SurveyModelSchema } from '../ai/survey-models';
import { AiUsageService } from '../common/ai-usage.service';
import { randomUUID } from 'node:crypto';
import { scopeInput, studyInput, type Study } from './study';
import { interpret, type VerifiedAdvice } from './interpret';
import { StatisticsStore } from './statistics-store';
import type { report } from './form-statistics';

export const insightInput = z
  .object({
    model: SurveyModelSchema,
    total: z.number().int().positive(),
    scope: scopeInput.optional(),
    study: studyInput.optional(),
    revision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
type Report = ReturnType<typeof report>;
type Question = Report['questions'][number];
function finding(q: Question) {
  const { missing, answered, average, kind, options } = q;
  const ranked = options.filter((o) => o.count).sort((a, b) => b.count - a.count);
  const top = ranked[0];
  const detail =
    average !== null
      ? `平均 ${average} 分（${options[0].label}–${options[options.length - 1].label} 分）。`
      : top
        ? `${ranked[1]?.count === top.count ? '並列最多的選項之一' : '最多人選'}「${top.label}」，${top.count} 人（${top.percent}%）。`
        : '';
  const evidence = `${answered} 份有作答。${detail}${missing ? '未填或未顯示 ' + missing + ' 份。' : ''}`;
  const actions: Record<string, string> = {
    sample: '繼續收集不同來源的有效回覆，再檢查目前的分布是否穩定。',
  };
  if (missing) actions.skip = '檢查跳題設定與選填條件，確認有多少人實際看過本題。';
  if (q.unclassified) actions.review = '核對外部表單是否改過選項，先確認未分類回覆的來源。';
  if (q.title.endsWith('（主題）'))
    actions.theme = '此處依關鍵字標示主題，可能同時命中多類。請在原表單抽樣核對分類，再針對常見主題追問。';
  if (kind === 'multi' && top && !actions.theme)
    actions.multiple = '各選項可能由同一人勾選。若要判斷取捨，可追加一題請填答者選出最重要的一項。';
  if (kind === 'single' && top) actions.choice = '下一輪可追問選擇理由，再比較不同收樣來源的選項排序。';
  if (average !== null) actions.spread = '對照高分與低分的集中程度，避免平均值掩蓋兩端的差異。';
  if (kind === 'presence' && answered) actions.presence = '如需內容分析，請由授權人員在原表單去識別後分類。';
  return { number: q.number, title: q.title, evidence, actions };
}

export function prepareInsights(stats: Report, study?: Study['data']) {
  const guide = study && interpret(study);
  const candidates = stats.questions
    .map((q) => {
      const fact = finding(q);
      const entry = study?.analysis.quality[q.number - 1];
      if (entry?.notes.length) fact.actions.quality = entry.notes.join('。');
      if (
        study &&
        study.analysis.ids.includes(q.number) &&
        ['scale', 'predict', 'segment'].includes(study.analysis.purpose)
      ) {
        const { purpose, focus } = study.analysis;
        const term = focus.find((line) => line.startsWith('Q' + q.number + ' · '));
        const profile = focus.find(
          (line) => line.startsWith('第 ') && line.includes('，Q' + q.number + ' 相對整體'),
        );
        fact.actions.plan =
          purpose === 'segment'
            ? (profile ?? focus[0])
            : term
              ? (purpose === 'scale' ? '探索性因素負荷 · ' : '多元迴歸 · ') + term
              : focus[0];
      }
      const axis = !!study?.cross && [study.cross.x, study.cross.y].includes(q.number);
      if (axis && guide) fact.actions.method = guide.academic + ' ' + guide.business;
      if (guide && study?.balance?.question === q.number)
        fact.actions.bias = guide.bias + ' 請核對收樣管道及不同群體的回覆率。';
      // No labels, response IDs, verbatims or individual values enter the prompt.
      const counts = q.options.map((o) => o.count).sort((a, b) => b - a);
      const signals = {
        number: q.number,
        type: q.kind,
        purpose: study?.analysis.purpose,
        actions: Object.keys(fact.actions),
        ...(axis && study?.cross && guide ? { method: guide.method, pairedEnough: study.cross.n >= 30 } : {}),
        ...(stats.total >= 5 && q.answered >= 5
          ? {
              answered: q.answered,
              missing: q.missing,
              topShares: counts.slice(0, 3).map((n) => Math.round((100 * n) / q.answered)),
              mean: q.average,
            }
          : { smallSample: true }),
      };
      return {
        fact,
        signals,
        priority:
          (axis ? 4 : 0) +
          (fact.actions.quality ? 3 : 0) +
          (fact.actions.plan ? 2 : 0) +
          (q.unclassified ? 2 : 0) +
          q.missing / stats.total +
          (counts[0] ?? 0) / stats.total,
      };
    })
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 40);
  return { candidates, prompt: JSON.stringify(candidates.map((c) => c.signals)) };
}
const system =
  '你是問卷研究員。按資料品質風險、分布與後續調查價值，挑選最多三個不同題號。每題從其 actions 選一項最有用的建議。quality 題目措辭與量尺檢查，plan 研究目標與模型限制，skip 查跳題，review 查異常選項，multiple 複選取捨，choice 單選原因，spread 量尺分布，presence 匿名分類，theme 關鍵字主題複核，method 依題型及配對數選擇檢定，bias 比較來源偏差，sample 擴大樣本。小樣本不得推論母體。只輸出 JSON {"picks":[{"number":1,"action":"sample"}]}，不得自行新增題號或行動。';
const output = z.object({
  picks: z
    .array(z.object({ number: z.number().int(), action: z.string() }))
    .min(1)
    .max(3),
});
@Injectable()
export class ExternalInsights {
  private readonly reports = new Map<
    string,
    { owner: string; id: string; revision: string; until: number; advice: VerifiedAdvice; key: string }
  >();
  verified(owner: string, id: string, revision: string, key?: string) {
    if (!key) return;
    const hit = this.reports.get(key);
    if (!hit || hit.until < Date.now() || hit.owner !== owner || hit.id !== id || hit.revision !== revision)
      throw new ConflictException('洞察已過期或統計資料有變動，請重新確認報告。');
    return hit.advice;
  }
  private readonly running = new Map<string, Promise<unknown>>();
  constructor(
    private readonly store: StatisticsStore,
    private readonly client: ZaiClient,
    private readonly usage: AiUsageService,
  ) {}
  async make(owner: string, id: string, request: z.infer<typeof insightInput>) {
    if (request.study && request.study.scope !== request.scope) throw new ConflictException('樣本範圍不符。');
    const study = request.scope
      ? (await this.store.study(owner, id, request.study ?? { scope: request.scope })).data
      : undefined;
    if (request.revision && request.revision !== study?.revision)
      throw new ConflictException('樣本已更新，請更新統計。');
    const stats = study ?? (await this.store.get(owner, id));
    if (!stats.questions.length || !stats.total || stats.total !== request.total)
      throw new ConflictException('統計已更新，請重新載入後再產生洞察。');
    const key = [owner, id, study?.revision ?? 'default', request.total, request.model].join(':');
    if (study)
      for (const [reportId, saved] of this.reports) {
        if (saved.key === key && saved.until > Date.now() && saved.advice.model !== 'local')
          return {
            ...saved.advice,
            reportId,
            revision: study.revision,
            cached: true,
            expiresAt: saved.until,
          };
      }
    const pending = this.running.get(key);
    if (pending) return pending;
    const work = this.generate(owner, stats, request.model, study)
      .then((result) => {
        if (!study) return result;
        for (const [k, v] of this.reports) if (v.until <= Date.now()) this.reports.delete(k);
        while (this.reports.size >= 100) this.reports.delete(this.reports.keys().next().value!);
        const reportId = randomUUID();
        this.reports.set(reportId, {
          owner,
          id,
          revision: study.revision,
          until: Date.now() + 1200000,
          key,
          advice: result,
        });
        return {
          ...result,
          reportId,
          revision: study.revision,
          expiresAt: this.reports.get(reportId)!.until,
        };
      })
      .finally(() => this.running.delete(key));
    this.running.set(key, work);
    return work;
  }
  private async generate(
    owner: string,
    stats: Report,
    model: z.infer<typeof SurveyModelSchema>,
    study?: Study['data'],
  ) {
    const { candidates, prompt } = prepareInsights(stats, study);
    const tokens = AiUsageService.estimateTokens(prompt + system) + 300;
    // Preserve the server-verified facts and offer a different applicable suggestion
    // when the same study-level action was picked for more than one question.
    const distinct = (items: VerifiedAdvice['items']) => {
      const seen = new Set<string>();
      return items.flatMap((item) => {
        const actions = candidates.find((v) => v.fact.number === item.number)!.fact.actions;
        const action = [
          item.action,
          actions.quality,
          actions.review,
          actions.skip,
          actions.method,
          actions.bias,
          ...Object.values(actions),
        ].find((a) => a && !seen.has(a));
        if (!action) return [];
        seen.add(action);
        return [{ ...item, action }];
      });
    };
    const local = (reason: string) => ({
      model: 'local',
      reason,
      total: stats.total,
      items: distinct(
        candidates.slice(0, 3).map(({ fact }) => {
          const { actions, ...f } = fact;
          return {
            ...f,
            action:
              actions.quality ??
              actions.plan ??
              actions.review ??
              actions.skip ??
              actions.method ??
              actions.bias ??
              Object.values(actions)[1] ??
              actions.sample,
          };
        }),
      ),
    });
    const quota = await this.usage.checkQuota(owner, 'analyze_responses');
    if (!quota.allowed || !(await this.usage.checkTokenBudget(owner, tokens)).allowed)
      return local('今日 AI 額度已用完');
    try {
      const response = await routeFree(this.client, model, 'analysis', async (options) => {
        const data = await this.client.jsonChat<unknown>(system, prompt, {
          ...options,
          promptKey: 'survey-insights-aggregate',
          promptVersion: 'external-v3',
          temperature: 0.1,
          maxTokens: 300,
          thinking: 'disabled',
        });
        const seen = new Set<number>();
        return output.parse(data).picks.map((p) => {
          const item = candidates.find((c) => c.fact.number === p.number);
          if (!item || !item.signals.actions.includes(p.action) || seen.has(p.number))
            throw new Error('Invalid selection');
          seen.add(p.number);
          const { actions, ...f } = item.fact;
          return { ...f, action: actions[p.action] };
        });
      });
      await Promise.allSettled([
        this.usage.incrementUsage(owner, 'analyze_responses'),
        this.usage.incrementTokenUsage(owner, tokens),
      ]);
      return { model: response.model, total: stats.total, items: distinct(response.value) };
    } catch {
      return local('未取得可驗證的 AI 結果');
    }
  }
}
