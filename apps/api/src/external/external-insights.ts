import { ConflictException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ZaiClient } from '../ai-audit/zai.client';
import { routeFree } from '../ai/model-fallback';
import { SurveyModelSchema } from '../ai/survey-models';
import { AiUsageService } from '../common/ai-usage.service';
import { scopeInput } from './study';
import { StatisticsStore } from './statistics-store';
import type { report } from './form-statistics';

export const insightInput = z
  .object({ model: SurveyModelSchema, total: z.number().int().positive(), scope: scopeInput.optional() })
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

export function prepareInsights(stats: Report) {
  const candidates = stats.questions
    .map((q) => {
      const fact = finding(q);
      // No labels, response IDs, verbatims or individual values enter the prompt.
      const counts = q.options.map((o) => o.count).sort((a, b) => b - a);
      const signals = {
        number: q.number,
        type: q.kind,
        actions: Object.keys(fact.actions),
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
        priority: (q.unclassified ? 2 : 0) + q.missing / stats.total + (counts[0] ?? 0) / stats.total,
      };
    })
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 40);
  return { candidates, prompt: JSON.stringify(candidates.map((c) => c.signals)) };
}
const system =
  '你是問卷研究員。按資料品質風險、分布與後續調查價值，挑選最多三個不同題號。每題從其 actions 選一項最有用的建議。skip 查跳題，review 查異常選項，multiple 複選取捨，choice 單選原因，spread 量尺分布，presence 匿名分類，theme 關鍵字主題複核，sample 擴大樣本。小樣本不得推論母體。只輸出 JSON {"picks":[{"number":1,"action":"sample"}]}，不得自行新增題號或行動。';
const output = z.object({
  picks: z
    .array(z.object({ number: z.number().int(), action: z.string() }))
    .min(1)
    .max(3),
});
@Injectable()
export class ExternalInsights {
  private readonly running = new Map<string, Promise<unknown>>();
  constructor(
    private readonly store: StatisticsStore,
    private readonly client: ZaiClient,
    private readonly usage: AiUsageService,
  ) {}
  async make(owner: string, id: string, request: z.infer<typeof insightInput>) {
    const stats = request.scope
      ? (await this.store.study(owner, id, { scope: request.scope })).data
      : await this.store.get(owner, id);
    if (!stats.questions.length || !stats.total || stats.total !== request.total)
      throw new ConflictException('統計已更新，請重新載入後再產生洞察。');
    const key = [owner, id, request.scope ?? 'default', request.total, request.model].join(':');
    const pending = this.running.get(key);
    if (pending) return pending;
    const work = this.generate(owner, stats, request.model).finally(() => this.running.delete(key));
    this.running.set(key, work);
    return work;
  }
  private async generate(owner: string, stats: Report, model: z.infer<typeof SurveyModelSchema>) {
    const { candidates, prompt } = prepareInsights(stats);
    const tokens = AiUsageService.estimateTokens(prompt + system) + 300;
    const local = (reason: string) => ({
      model: 'local',
      reason,
      total: stats.total,
      items: candidates.slice(0, 3).map(({ fact }) => {
        const { actions, ...f } = fact;
        return {
          ...f,
          action: actions.review ?? actions.skip ?? Object.values(actions)[1] ?? actions.sample,
        };
      }),
    });
    const quota = await this.usage.checkQuota(owner, 'analyze_responses');
    if (!quota.allowed || !(await this.usage.checkTokenBudget(owner, tokens)).allowed)
      return local('今日 AI 額度已用完');
    try {
      const response = await routeFree(this.client, model, 'analysis', async (options) => {
        const data = await this.client.jsonChat<unknown>(system, prompt, {
          ...options,
          promptKey: 'survey-insights-aggregate',
          promptVersion: 'external-v1',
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
      return { model: response.model, total: stats.total, items: response.value };
    } catch {
      return local('未取得可驗證的 AI 結果');
    }
  }
}
