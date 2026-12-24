import { cautiousClaim } from './claim-check';
import { CF, OR, type FreeResultModel } from '../ai/provider-catalog';
import { routeFree, withModelFallback } from '../ai/model-fallback';
import { redactPayload, isContactField } from '../common/pii';
import { Injectable, Logger } from '@nestjs/common';
import { DEFAULT_SURVEY_MODEL, type SurveyModel } from '../ai/survey-models';
import { ZaiClient, ZaiError } from '../ai-audit/zai.client';
import {
  insightsCacheKey,
  getCachedInsight,
  setCachedInsight,
} from './analysis/insights-cache';
import { redactPii } from './analysis/anonymizer';

// SurveyStatsInput has no population benchmark or historical comparison group.
// Drop the whole claim, never reverse its meaning or substitute a guessed baseline.
function reportClaimFilter(stats: SurveyStatsInput) {
  // The prompt supplies rounded percentages for individual options only. Do
  // not let the model combine overlapping groups or invent thresholds.
  const rows = stats.questionStats.map((q, i) => ({ ...q, num: q.questionNumber ?? i + 1 }));
  const unsupported =
    /(?:高於|低於|超過|不及)\s*(?:業界|行業|市場|同業|全國|全體|一般|歷史)?\s*(?:平均|常模)|(?:above|below)[ -](?:(?:industry|national) )?average/i;
  const threshold =
    /(?:超過|高於|低於|不足|多於|少於|至少|至多|[<>≥≤]|(?:more|less) than|over|under)\s*\d+(?:\.\d+)?\s*[%％]/i;
  return (text: string, heading?: string) =>
    text.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '')
      .split(/(?<=[。！？!?\n])|(?<=\.)(?=\s)/u)
      .filter((sentence) => {
        if (
          !cautiousClaim(sentence, true) || unsupported.test(sentence) ||
          threshold.test(sentence) ||
          /(?:證明|確定|必然).{0,12}(?:導致|因果關係)/.test(sentence)
        )
          return false;
        const scope = (heading ?? '') + ' ' + sentence;
        const numbers = Array.from(scope.matchAll(/(?:\bQ\s*|第\s*)(\d+)(?:\s*題)?/gi), (m) => Number(m[1]));
        if (numbers.some((n) => !rows.some((q) => q.num === n))) return false;
        const byTitle = rows.filter(
          (q) => q.title && (q.title === heading || (q.title.length >= 3 && scope.includes(q.title))),
        );
        const candidates = (byTitle.length ? byTitle : rows).filter(
          (q) => !numbers.length || numbers.includes(q.num),
        );
        if (!candidates.length) return false;
        // Never let a statistic borrow a matching value from another question.
        if (numbers.length > 1 && /[%％]|平均|中位數|標準差|NPS|淨推薦值|\d\s*[份人]/i.test(sentence)) return false;
        const scoped = numbers.length > 0 || byTitle.length > 0;
        const count = scoped ? (candidates.length === 1 ? candidates[0].totalAnswers : null) : stats.totalResponses;
        const sample = /(?:共|總計|本次有|樣本(?:數)?(?:為)?|有效回答(?:為)?|[nN]\s*=)\s*(\d+|[零一二兩三四五六七八九十]+)\s*(?:份|人)?/g;
        for (const [, raw] of sentence.matchAll(sample)) {
          const n = /^\d+$/.test(raw) ? Number(raw) : '零一二三四五六七八九十'.indexOf(raw.replace('兩','二'));
          if (n < 0 || n !== count) return false;
        }
        for (const [, metric, v, max] of sentence.matchAll(
          /(平均(?:數|分數|分)?|中位數|標準差|NPS|淨推薦值)\s*(?:為|是|約為?|[:：=])?\s*([+-]?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?/gi,
        )) {
          const values = candidates.flatMap((q) => {
            const value = /NPS|淨推薦值/i.test(metric)
              ? q.npsScore
              : metric === '中位數'
                ? q.descriptive?.median
                : metric === '標準差'
                  ? q.descriptive?.stddev
                  : (q.averageRating ?? q.descriptive?.mean);
            return value == null ? [] : [{ value, max: q.ratingMax ?? 5 }];
          });
          if (
            values.length !== 1 ||
            values.some((x) => !matchesNumber(x.value, v) || (max && x.max !== Number(max)))
          )
            return false;
        }
        for (const [, pct] of sentence.matchAll(/(\d+(?:\.\d+)?)\s*[%％]/g)) {
          const options = candidates.flatMap((q) =>
            q.totalAnswers
              ? (q.optionCounts ?? [])
                  .filter(
                    (o) => o.label.trim() && sentence.toLowerCase().includes(o.label.trim().toLowerCase()),
                  )
                  .map((o) => Math.round((100 * o.count) / q.totalAnswers))
              : [],
          );
          if (options.length !== 1 || options[0] !== Number(pct)) return false;
        }
        // Each surviving digit must be part of a checked span or a literal label.
        let rest = sentence.replace(sample, ' ')
          .replace(/(?:\bQ\s*|第\s*)\d+(?:\s*題)?/gi, ' ')
          .replace(/(平均(?:數|分數|分)?|中位數|標準差|NPS|淨推薦值)\s*(?:為|是|約為?|[:：=])?\s*[+-]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?/gi, ' ')
          .replace(/\d+(?:\.\d+)?\s*[%％]/g, ' ');
        if (rest.includes('%')) return false;
        let qualityOK = true;
        rest = rest.replace(/品質(?:分數|分|評分)\s*(?:為|是|[:=])?\s*(\d+(?:\.\d+)?)/g, (_, raw) => {
          const score = stats.qualityDistribution?.avgScore;
          if (score == null || !matchesNumber(score, raw)) qualityOK = false;
          return ' ';
        });
        if (!qualityOK) return false;
        // A model identifier by itself contains version digits, not survey values.
        if (/^[a-z]+-\d+(?:\.\d+)?-[a-z]+$/i.test(sentence.trim())) return true;
        for (const q of candidates) for (const o of q.optionCounts ?? []) {
          if (/\d/.test(o.label) && /[^\d.]/.test(o.label)) rest = rest.split(o.label).join(' ');
        }
        return !/\d|[零一二兩三四五六七八九十百千萬]+\s*(?:人|份|成|分之)/.test(rest);
      })
      .join('')
      .trim();
}

function matchesNumber(value: number, token: string) {
  const places = (token.split('.')[1] ?? '').length;
  return (
    Number.isFinite(value) &&
    (value === Number(token) ||
      (places > 0 && places < 12 && Number(value.toFixed(places)) === Number(token)))
  );
}

// Compare generated numbers only to the aggregate payload visible to the model.
// A reported p-value cannot borrow a matching number from a different metric.
function supportedInterpretation(text: string, payload: unknown) {
  if (!cautiousClaim(text, !!payload && typeof payload === 'object' && ('pearsonR' in payload || 'predictors' in payload))) return false;
  text = text.normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '');
  if (payload && typeof payload === 'object') {
    const data = payload as Record<string, unknown>;
    // Models can repeat a true number under the wrong label. Bind each
    // supported top-level metric before allowing the general token check.
    for (const [, name, value, percent] of text.matchAll(/(調整後\s*R\^?2|R\^?2|Pearson|Spearman|樣本數|\bn\b)\s*(?:相關係數|相關)?\s*(?:為|是|約|[:=])?\s*([+-]?\d*\.?\d+)\s*(%?)/gi)) {
      const key = name.startsWith('調整') ? 'adjustedRSquared' : /^r/i.test(name) ? 'rSquared'
        : /^p/i.test(name) ? 'pearsonR' : /^s/i.test(name) ? 'spearmanR' : 'n';
      const x = data[key];
      if (typeof x !== 'number' || !matchesNumber(percent ? x * 100 : x, value)) return false;
    }
    if ('predictors' in data && /(?:VIF|信賴區間|標準誤|係數|β|\bSE\b)[^。；]{0,10}\d/i.test(text)) return false;
    text = text.replace(/R\^?2/gi, 'R');
  }
  const values: number[] = [],
    ps: number[] = [];
  function collect(x: unknown, key = '') {
    if (typeof x === 'number') {
      values.push(x);
      if (/^(p|pValue|p_value)$/i.test(key)) ps.push(x);
    } else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) collect(v, k);
  }
  collect(payload);
  let valid = true;
  const rest = text.replace(/\bp\s*(?:值)?\s*(<=|>=|=|為|<|>|≤|≥)\s*(\d*\.?\d+)/gi, (_, op, v) => {
    if (
      !ps.some((p) =>
        op === '<'
          ? p < +v
          : op === '>'
            ? p > +v
            : op === '≤' || op === '<='
              ? p <= +v
              : op === '≥' || op === '>='
                ? p >= +v
                : matchesNumber(p, v),
      )
    )
      valid = false;
    return '';
  });
  if (!valid || /(?:證明|確定|必然).{0,12}(?:導致|因果關係)/.test(text)) return false;
  if (ps.length === 1) {
    const negative = /(?:不|未達|沒有|未呈現|未達到|無)(?:統計上?的?)?顯著/.test(text);
    const positive = /顯著/.test(text.replace(/(?:不|未達|沒有|未呈現|未達到|無)(?:統計上?的?)?顯著/g, ''));
    if ((negative && ps[0] < 0.05) || (positive && ps[0] >= 0.05)) return false;
  }
  for (const [, v, pct] of rest.matchAll(/([+-]?(?:\d*\.)?\d+)\s*([%％]?)/g)) {
    if (!values.some((x) => matchesNumber(pct ? 100 * x : x, v))) return false;
  }
  return true;
}

export type ReportType = 'simple' | 'detailed';

export interface SurveyInsights {
  model?: FreeResultModel;
  requestedModel?: SurveyModel;
  fallbackReason?: 'low_sample' | 'unavailable' | 'no_data';
  reportType: ReportType;
  summary: string;
  keyFindings: string[];
  concerns: string[];
  recommendations: string[];
  // ─── detailed 報告才有的進階區塊（simple 為 undefined）─────────────────────
  /** 逐題深入洞察 */
  questionBreakdown?: Array<{ question: string; insight: string }>;
  /** 交叉/關聯發現（跨題、跨樣本的模式） */
  crossFindings?: string[];
  /** 方法與信賴度說明（樣本量、品質、偏差、解讀注意） */
  methodology?: string;
  sampleSize: number;
  generatedAt: string;
}

export interface TextSentimentResult {
  question: string;
  sampleSize: number;
  positive: number;
  neutral: number;
  negative: number;
  themes: Array<{
    label: string;
    frequency: 'high' | 'medium' | 'low';
    examples: string[];
  }>;
  generatedAt: string;
}

export interface ResponseSentiment {
  responseId: string;
  questionId: string;
  text: string;
  sentiment: 'positive' | 'neutral' | 'negative';
}

export interface ResponseSentimentsResult {
  surveyId: string;
  questionId: string;
  sentiments: ResponseSentiment[];
  generatedAt: string;
}

interface QuestionStatInput {
  excludeFromInsights?: boolean;
  questionNumber?: number;
  npsScore?: number | null;
  eligibleCount?: number;
  blankCount?: number;
  invalidCount?: number;
  skippedCount?: number;
  unknownCount?: number;
  questionId: string;
  title: string;
  type: string;
  totalAnswers: number;
  optionCounts?: Array<{ label: string; count: number }>;
  matrixRows?: Array<{ label: string; answered: number; cells: Array<{ label: string; count: number }> }>;
  multiple?: boolean;
  variant?: unknown;
  descriptive?: { mean: number; median: number; stddev: number } | null;
  averageRating?: number | null;
  ratingMax?: number;
  sampleTexts?: Array<string | null>;
}

function temporalLabel(q: QuestionStatInput) {
  if (q.type !== 'text') return null;
  return q.variant === 'date' ? '日期題' : q.variant === 'time' ? '時間題' : null;
}

// Reuse the dashboard's valid numeric answers without exposing individual values.
function numericSummary(q: QuestionStatInput): string | null {
  if (q.type !== 'text' || q.variant !== 'numeric' || !q.descriptive || !q.totalAnswers) return null;
  const { mean, median, stddev } = q.descriptive;
  if (![mean, median, stddev].every(Number.isFinite)) return null;
  return redactPii(`平均數 ${mean.toFixed(2)}、中位數 ${median.toFixed(2)}、標準差 ${stddev.toFixed(2)}`);
}

interface SurveyStatsInput {
  title: string;
  totalResponses: number;
  questionStats: QuestionStatInput[];
  // 由 getSurveyStats 一併帶入；detailed 報告用來補「樣本品質/信賴度」說明
  qualityDistribution?: {
    total: number;
    passed: number;
    suspicious: number;
    rejected: number;
    unaudited: number;
    avgScore: number | null;
  };
}

export function prepareInsightStats(input: SurveyStatsInput): SurveyStatsInput {
  // 先遮蔽再截斷，讓模型、引文、快取與備援報告共用同一份去識別化資料。
  return {
    ...input,
    title: redactPii(input.title),
    questionStats: input.questionStats.flatMap((q, index) => {
      // 排除檢核與個資題，保留原題號，避免引文或百分比查核引用被排除的答案。
      if (q.excludeFromInsights || (q.type === 'text' && isContactField(q.title))) return [];
      return [{
        ...q,
        questionNumber: index + 1,
        title: redactPii(q.title),
        matrixRows: redactPayload(q.matrixRows),
        optionCounts: q.optionCounts?.map(o => ({ ...o, label: redactPii(o.label) })),
        sampleTexts: q.type === 'text' && q.variant !== 'numeric' && !temporalLabel(q)
          ? q.sampleTexts?.map(redactPii) : [],
      }];
    }),
  };
}

@Injectable()
export class AiInsightsService {
  private readonly logger = new Logger(AiInsightsService.name);
  constructor(private readonly zai: ZaiClient) {}

  /**
   * 把問卷統計丟給 LLM，得到結構化洞察。
   * @param reportType simple = 精簡摘要（預設）；detailed = 加逐題洞察 + 交叉發現 + 方法說明
   * 當樣本 < 3 或 LLM 失敗時，回退到 deterministic 規則生成的 fallback insights。
   */
  async analyze(
    input: SurveyStatsInput,
    reportType: ReportType = 'simple',
    model: SurveyModel = DEFAULT_SURVEY_MODEL,
  ): Promise<SurveyInsights> {
    const stats = prepareInsightStats(input);
    const sampleSize = stats.totalResponses;

    // 有人交卷仍可能只填了個資或檢核題，不能用交卷數判斷有無分析資料。
    if (!stats.questionStats.some(q => q.totalAnswers > 0)) {
      const hasQuestions = stats.questionStats.length > 0;
      return {
        reportType, fallbackReason: 'no_data', sampleSize, generatedAt: new Date().toISOString(),
        summary: hasQuestions
          ? '可分析的題目尚無有效作答，請收到有效回答後再生成報告。'
          : '這份問卷沒有可分析的題目。個資、加密及注意力檢核題均不列入分析。',
        keyFindings: [], concerns: hasQuestions ? ['尚無有效作答可分析'] : [], recommendations: [],
        ...(reportType === 'detailed' ? { questionBreakdown: [], crossFindings: [] } : {}),
      };
    }

    // 樣本太少時跳過 LLM call，避免浪費 token
    if (sampleSize < 3) {
      return this.fallback(stats, '樣本數過少（< 3），尚不足以產生統計洞察', reportType);
    }

    // 兩層快取(L1 in-process 30 分鐘 + L2 Redis 跨進程共享,degradation-safe):
    // 相同 stats + model + reportType 直接回,免 LLM token。fallback 路徑不入 cache → 下次重試。設計文件 §5.4。
    const cacheKey = insightsCacheKey({ stats, model }, reportType);
    const hit = await getCachedInsight<SurveyInsights>(cacheKey);
    if (hit) {
      this.logger.log(`AI insights cache hit (${reportType})`);
      return redactPayload(hit);
    }

    const detailed = reportType === 'detailed';
    const prompt = this.buildPrompt(stats, reportType);
    const system = detailed
      ? '你是一名資深問卷研究分析師，正在撰寫一份「詳細分析報告」。你的回應**必須**是一個合法的 JSON 物件，' +
        '不可包含任何 markdown 標記、code fence、前後贅字或註解，直接以 { 開頭、以 } 結尾。' +
        '所有內容用繁體中文，絕對不可編造資料中沒有的內容。JSON 必須包含這些 key：' +
        'summary (string), keyFindings (string array), concerns (string array), recommendations (string array), ' +
        'questionBreakdown (array of {question:string, insight:string}，逐題各 1 句洞察), ' +
        'crossFindings (string array，跨題/關聯的觀察), methodology (string，樣本量/品質/偏差/解讀限制說明)。'
      : '你是一名專業的問卷分析師。你的回應**必須**是一個合法的 JSON 物件，' +
        '不可包含任何 markdown 標記、code fence、前後贅字或註解，直接以 { 開頭、以 } 結尾。' +
        '所有條目用繁體中文，每項精簡（≤ 40 字），絕對不可編造資料中沒有的內容。' +
        'JSON 必須包含這四個 key：summary (string), keyFindings (string array), ' +
        'concerns (string array), recommendations (string array)。';

    try {
      const { value: parsed, ...source } = await routeFree(this.zai, model, 'analysis', async options => {
        const aggregate = options.model === CF || options.model === OR;
        const safePrompt = aggregate ? this.buildPrompt({
          ...stats, questionStats: stats.questionStats.map(q => ({ ...q, sampleTexts: [] })),
        }, reportType) : prompt;
        const raw = await this.zai.chat(
          [
            { role: 'system', content: system },
            { role: 'user', content: safePrompt },
          ],
          // Only cache validated reports below. Never replay malformed JSON on retry.
          { ...options, promptKey: aggregate ? 'survey-insights-aggregate' : 'survey-insights', temperature: 0.3, maxTokens: detailed ? 14000 : 8000, jsonMode: true, cache: false },
        );
        try {
          const result = redactPayload(this.parseJson(raw));
          if (typeof result.summary !== 'string' || !result.summary.trim()) throw new Error('Missing summary');
          return result;
        } catch {
          throw new ZaiError('parse', 'Invalid insight report JSON', 1);
        }
      });
      const cleanClaim = reportClaimFilter(stats);
      const summary = typeof parsed.summary === 'string' ? cleanClaim(parsed.summary) : '';
      if (!summary) {
        throw new Error('AI report has no usable summary');
      }

      const claims = (value: unknown) => this.toArray(value).map(text=>cleanClaim(text)).filter(Boolean);
      const base: SurveyInsights = {
        ...source,
        reportType,
        summary: summary.slice(0, detailed ? 600 : 300),
        keyFindings: this.withEvidenceQuotes(
          claims(parsed.keyFindings),
          stats,
        ).slice(0, detailed ? 10 : 6),
        concerns: claims(parsed.concerns).slice(0, detailed ? 6 : 4),
        recommendations: claims(parsed.recommendations).slice(0, detailed ? 8 : 5),
        sampleSize,
        generatedAt: new Date().toISOString(),
      };

      if (sampleSize < 30) {
        base.concerns.unshift('有效樣本少於 30 份，只描述本次答卷，無法據此推論全體。');
      }
      if (detailed) {
        base.questionBreakdown = this.toBreakdown(parsed.questionBreakdown)
          .map(item => ({ ...item, insight: cleanClaim(item.insight,item.question) }))
          .filter(item => item.insight)
          .slice(0, 30);
        base.crossFindings = claims(parsed.crossFindings).slice(0, 8);
        const m = typeof parsed.methodology === 'string' ? cleanClaim(parsed.methodology) : '';
        base.methodology = m ? m.slice(0, 600) : undefined;
      }

      // 僅快取成功結果（fallback 不快取，方便下次 retry）
      // A temporary switch must not pin future 4.7 requests to a 4.5 report.
      if (!source.requestedModel) await setCachedInsight(cacheKey, base);
      return base;
    } catch (err) {
      this.logger.error(`Z.ai AI insights (${reportType}) failed, returning fallback`);
      return this.fallback(stats, 'AI 服務暫時不可用，以下為基本統計摘要', reportType);
    }
  }

  /** 解析 LLM 回傳的 questionBreakdown array */
  private toBreakdown(v: unknown): Array<{ question: string; insight: string }> {
    if (!Array.isArray(v)) return [];
    return v
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return {
          question: String(o.question ?? '').slice(0, 120),
          insight: String(o.insight ?? '').slice(0, 200),
        };
      })
      .filter((b) => b.question && b.insight);
  }

  // ─── 進階統計 AI 解讀 ──────────────────────────────────────────────────────

  /**
   * 把已算好的進階統計結果（差異性分析 / 迴歸）交給 LLM，產生白話解讀。
   * 統計數字由後端 deterministic 計算，AI 只負責「翻譯成人話 + 提醒解讀限制」，不重算、不編造。
   */
  async interpretStatistics(
    analysisLabel: string,
    surveyTitle: string,
    result: unknown,
  ): Promise<{ interpretation: string; caveats: string[]; generatedAt: string; model?: FreeResultModel; requestedModel?: SurveyModel; unavailable?: boolean }> {
    const fallback = (note: string) => ({
      unavailable: true,
      interpretation: note,
      caveats: [],
      generatedAt: new Date().toISOString(),
    });
    const rawStats = (result ?? {}) as Record<string, unknown>;
    const size = rawStats.n ?? rawStats.completeResponseCount ?? rawStats.total ?? rawStats.totalRespondents ??
      (Array.isArray(rawStats.groups) && rawStats.groups.every(g => typeof g?.n === 'number')
        ? rawStats.groups.reduce((sum, group) => sum + group.n, 0) : undefined);
    if ((typeof size === 'number' && size < 3) || ['test','pearsonR','cronbachAlpha','rSquared'].some(k => rawStats[k] === null))
      return fallback('有效樣本或變異不足，請先查看原始統計並增加有效答卷。');
    const warnings = typeof size === 'number' && size < 30 ? ['有效樣本少於 30 份，結果僅供探索。'] : [];
    const correlation = 'pearsonR' in Object(rawStats);
    const regression = Array.isArray(rawStats.predictors);
    if (correlation) warnings.push('只分析兩題皆有效的配對。相關程度不能用來推論因果或宣稱顯著。');
    if (regression) {
      warnings.push('各預測變數使用同一模型內的 Holm 校正 p 值。預測關係不代表因果。');
      if ((rawStats.predictors as {vif?:number}[]).some(row => (row?.vif ?? 0) >= 5))
        warnings.push('有預測變數的 VIF 達 5，個別係數可能不穩定，請對照迴歸診斷。');
    }
    try {
      const system = '你是資深問卷統計分析師，為非統計背景的問卷建立者解讀「已經算好的」統計結果。' +
        '所有數字都是後端精確計算的事實，你不可重算、不可更改、不可編造任何數字。' +
        '沿用輸入的分析類型。組間差異檢定不可稱為相關性分析。' +
        '用繁體中文，平實白話，避免艱澀術語（必要時用括號簡短說明）。' +
        '嚴格遵守以下 JSON 結構，保留英文鍵名，interpretation 必須為一段文字。' +
        '{"interpretation":"用三到五句話說明結果與實務意義","caveats":["解讀限制一","解讀限制二"]}';
      const aggregateJson = JSON.stringify(redactPayload(result), (key,value) =>
        (correlation && key === 'paired') || (regression && key === 'p') ? undefined :
        /^(?:id|[a-zA-Z]+Ids?)$/.test(key) ? undefined : value) ?? '{}';
      const prompt = [
        `問卷標題：${redactPii(surveyTitle)}`,
        `分析類型：${redactPii(analysisLabel)}`,
        '統計結果（JSON）：',
        aggregateJson,
        '',
        '限本次觀察，不作因果或全體推論。',
        correlation ? '只描述 Pearson 線性與 Spearman 等級相關，不評論顯著性。'
          : regression ? '只描述預測關係和解釋力。顯著性以系統的 Holm 校正表格為準，勿自行判定。'
          : '請用白話解讀這個結果，並列出解讀時該注意的限制。p < 0.05 視為統計顯著。',
      ].join('\n');
      const { value: r, ...source } = await routeFree(this.zai, DEFAULT_SURVEY_MODEL, 'analysis', async options => {
        // A valid JSON envelope can still be missing a usable answer. Do not cache
        // that response or let it prevent the other free model from trying.
        const data = await this.zai.jsonChat<{ interpretation?: unknown; caveats?: unknown }>(system, prompt, {
          ...options, temperature: 0.2, promptKey: 'statistics-interpretation', cache: false,
        });
        const raw = data?.interpretation;
        const interpretation = Array.isArray(raw) && raw.every(v => typeof v === 'string')
          ? raw.map(v => v.trim()).filter(Boolean).join(' ')
          : typeof raw === 'string' ? raw.trim() : '';
        if (!interpretation) throw new ZaiError('parse', 'Missing statistical interpretation', 1);
        const payload=JSON.parse(aggregateJson);
        if(!supportedInterpretation(redactPii(interpretation),payload))
          throw new ZaiError('parse','Unsupported statistical claim',1);
        return { interpretation, caveats: Array.isArray(data.caveats) ? data.caveats.filter(c=>typeof c==='string'&&supportedInterpretation(redactPii(c),payload)) : [] };
      });
      return {
        ...source,
        interpretation: redactPii(r.interpretation).slice(0, 800),
        caveats: warnings.concat(Array.isArray(r.caveats) ? r.caveats.filter(c => typeof c === 'string').map(c => redactPii(c)) : [])
          .filter(c => c && !(/差異|檢定|ANOVA/.test(analysisLabel) && /(?:這|本次|此)(?:是|為|屬於)?(?:相關性?|相關係數)分析/.test(c)))
          .slice(0, 4),
        generatedAt: new Date().toISOString(),
      };
    } catch {
      this.logger.error('Statistics interpretation failed');
      return fallback('AI 解讀暫時不可用，請直接參考上方統計數字。');
    }
  }

  // ─── 開放題情緒分析 ──────────────────────────────────────────────────────

  async analyzeTextSentiment(
    question: string,
    texts: string[],
  ): Promise<TextSentimentResult> {
    if (isContactField(question)) texts = [];
    question = redactPii(question);
    if (texts.length === 0) {
      return {
        question,
        sampleSize: 0,
        positive: 0, neutral: 0, negative: 0,
        themes: [],
        generatedAt: new Date().toISOString(),
      };
    }

    const enumerated = texts.slice(0, 30).map((t, i) => `${i + 1}. "${redactPii(t).slice(0, 200)}"`).join('\n');
    const prompt = [
      `題目：「${redactPii(question)}」`,
      `共 ${texts.length} 筆回答（最多顯示 30 筆）：`,
      enumerated,
      '',
      '請回傳 JSON：',
      '{',
      '  "positive": <正向回答數>,',
      '  "neutral": <中性回答數>,',
      '  "negative": <負向回答數>,',
      '  "themes": [',
      '    { "label": "主題", "frequency": "high|medium|low", "examples": ["代表性回答片段"] }',
      '  ]',
      '}',
      '',
      '請：',
      '- positive + neutral + negative 加總 = 顯示數量',
      '- themes 列 3-5 個關鍵主題',
      '- examples 每個 themes 1-2 個（用引用片段，≤ 30 字）',
      '- 禁編造，所有 examples 必須來自上方回答',
    ].join('\n');

    try {
      const { value: r } = await withModelFallback(this.zai, DEFAULT_SURVEY_MODEL, options => this.zai.jsonChat<{
        positive: number; neutral: number; negative: number;
        themes: Array<{ label: string; frequency: 'high' | 'medium' | 'low'; examples: string[] }>;
      }>(
        '你是文字情緒分類專家。給出 JSON 統計，繁體中文。' +
          'positive/neutral/negative 是整數計數，3 者加總 ≤ 樣本數。' +
          'themes 抓出反覆出現的關鍵主題。禁編造。',
        prompt,
        { ...options, promptKey: 'sentiment', temperature: 0.2 },
      ));
      return {
        question,
        sampleSize: texts.length,
        positive: r.positive ?? 0,
        neutral: r.neutral ?? 0,
        negative: r.negative ?? 0,
        themes: redactPayload(r.themes ?? []).slice(0, 5),
        generatedAt: new Date().toISOString(),
      };
    } catch (err) {
      this.logger.error('Sentiment analysis failed');
      return {
        question,
        sampleSize: texts.length,
        // 中性 fallback
        positive: 0, neutral: texts.length, negative: 0,
        themes: [],
        generatedAt: new Date().toISOString(),
      };
    }
  }

  // ─── 逐筆回應情緒分析（per-response sentiment badges）───────────────────────

  /**
   * 對指定題目的每一筆文字回答做逐筆情緒分析，回傳 ResponseSentimentsResult。
   * 會將回答分批送 LLM（每批最多 30 筆），每筆標注 positive / neutral / negative。
   * 若 LLM 失敗則 fallback 全標 neutral。
   */
  async analyzeResponseSentiments(
    surveyId: string,
    questionId: string,
    answers: Array<{ responseId: string; text: string }>,
  ): Promise<ResponseSentimentsResult> {
    const empty: ResponseSentimentsResult = {
      surveyId,
      questionId,
      sentiments: [],
      generatedAt: new Date().toISOString(),
    };
    if (answers.length === 0) return empty;

    // 過濾掉空白回答
    const valid = answers.filter(a => a.text.trim()).map(a => ({ ...a, text: redactPii(a.text) }));
    if (valid.length === 0) return empty;

    const sentiments: ResponseSentiment[] = [];

    // 分批處理，每批最多 30 筆
    const BATCH = 30;
    for (let offset = 0; offset < valid.length; offset += BATCH) {
      const batch = valid.slice(offset, offset + BATCH);
      const enumerated = batch
        .map((a, i) => (i + 1) + '. ' + JSON.stringify(a.text.slice(0, 200)))
        .join('\n');

      const prompt = [
        `以下共 ${batch.length} 筆文字回答，請為每一筆標注情緒：`,
        enumerated,
        '',
        '請回傳 JSON array，每個元素：',
        '{ "idx": <編號從1開始>, "sentiment": "positive|neutral|negative" }',
        '',
        '規則：',
        '- 每筆都要標，不可遺漏',
        '- positive: 正面/滿意/贊同/開心',
        '- neutral: 中性/描述性/無明顯傾向',
        '- negative: 負面/不滿/批評/抱怨',
        '- 不可編造，只根據文字內容判斷',
      ].join('\n');

      const byIndex = new Map<number, ResponseSentiment['sentiment']>();
      try {
        const { value: r } = await withModelFallback(this.zai, DEFAULT_SURVEY_MODEL, options => this.zai.jsonChat<
          Array<{ idx: number; sentiment: 'positive' | 'neutral' | 'negative' }>
        >(
          '你是文字情緒分類專家。請回傳 JSON array，為每筆回答標注情緒。繁體中文判斷。',
          prompt,
          { ...options, promptKey: 'response-sentiment', temperature: 0.1 },
        ));

        if (Array.isArray(r)) for (const item of r) {
          if (!Number.isInteger(item?.idx) || item.idx < 1 || item.idx > batch.length) continue;
          const label = item.sentiment;
          byIndex.set(item.idx, label === 'positive' || label === 'negative' ? label : 'neutral');
        }
      } catch {
        this.logger.warn('Per-response sentiment analysis unavailable, falling back to neutral');
      }
      batch.forEach((answer, i) => sentiments.push({
        ...answer, questionId, sentiment: byIndex.get(i + 1) ?? 'neutral',
      }));
    }

    return {
      surveyId,
      questionId,
      sentiments,
      generatedAt: new Date().toISOString(),
    };
  }

  // ─── Prompt 組合 ──────────────────────────────────────────────────────────

  private buildPrompt(stats: SurveyStatsInput, reportType: ReportType = 'simple'): string {
    const detailed = reportType === 'detailed';
    const lines: string[] = [];
    lines.push(`問卷標題：${stats.title}`);
    lines.push(`有效樣本數：${stats.totalResponses}`);
    if (stats.qualityDistribution && stats.qualityDistribution.total > 0) {
      const q = stats.qualityDistribution;
      lines.push(
        `樣本品質：通過 ${q.passed} / 疑似 ${q.suspicious} / 退件 ${q.rejected} / 未審核 ${q.unaudited}` +
          (q.avgScore !== null ? `，平均品質分 ${q.avgScore}` : ''),
      );
    }
    lines.push('');
    lines.push('題目統計：');

    stats.questionStats.forEach((q, i) => {
      const type = q.variant === 'numeric' ? '數字題' : temporalLabel(q) ?? this.translateType(q.type);
      lines.push(`Q${q.questionNumber ?? i + 1}（${type}）：${q.title}`);
      lines.push(`  作答人數：${q.totalAnswers}`);
      if (q.eligibleCount != null) lines.push(`  適用 ${q.eligibleCount}，跳題 ${q.skippedCount}，留白 ${q.blankCount}，無效 ${q.invalidCount}，顯示狀況不明 ${q.unknownCount}`);
      if (q.npsScore != null) lines.push('  淨推薦值 NPS ' + q.npsScore + '（不是平均分數）');
      const numeric = numericSummary(q);
      if (numeric) lines.push('  ' + numeric);
      if (q.variant === 'ranking') lines.push('  排序題僅統計第一名次數。');
      if (q.matrixRows?.length) {
        lines.push(q.multiple ? '  複選矩陣，列內選項人數可以重疊。' : '  單選矩陣');
        for (const row of q.matrixRows.slice(0, 12)) {
          lines.push('  ' + row.label.slice(0, 60) + '（' + row.answered + ' 人）：' +
            row.cells.slice(0, 12).map(cell => cell.label.slice(0, 40) + ' ' + cell.count).join('、'));
        }
      }
      if (q.optionCounts && q.optionCounts.length > 0) {
        const total = q.totalAnswers || 1;
        q.optionCounts.forEach((o) => {
          const pct = Math.round((o.count / total) * 100);
          lines.push(`  - ${o.label}：${o.count} 票 (${pct}%)`);
        });
      }
      if (typeof q.averageRating === 'number') {
        lines.push(`  平均分數：${q.averageRating.toFixed(2)} / ${q.ratingMax ?? 5}`);
      }
      if (q.sampleTexts && q.sampleTexts.length > 0) {
        lines.push('  文字回答樣本：');
        q.sampleTexts.filter(Boolean).slice(0, 8).forEach((t) => {
          lines.push(`    "${String(t).slice(0, 120)}"`);
        });
      }
      lines.push('');
    });

    lines.push('---');
    lines.push('結論只限本次樣本，不可推論所有人。沒有外部比較基準，評分只列本題平均分及滿分，不評為高於或低於平均。');
    lines.push('摘要用文字歸納。引用百分比時須附選項原名並原樣引用該選項比例，不得自行合併選項、改用門檻或加上「超過」等推算。');
    lines.push('只有直接相關的文字觀察才可引用原文，數字與比例不附個別留言。');
    if (detailed) {
      lines.push('請產生一份「詳細分析報告」，回傳 JSON，格式為：');
      lines.push('{');
      lines.push('  "summary": "3-5 句的整體洞察與脈絡",');
      lines.push('  "keyFindings": ["主要發現（可較多、含具體數字與短引述）", "..."],');
      lines.push('  "questionBreakdown": [{ "question": "題目（精簡）", "insight": "該題 1 句深入洞察" }],');
      lines.push('  "crossFindings": ["跨題/關聯觀察，未提供聯合分布時請回空陣列"],');
      lines.push('  "concerns": ["資料品質/偏差/代表性注意事項"],');
      lines.push('  "recommendations": ["具體可執行的後續建議"],');
      lines.push('  "methodology": "說明樣本量、品質分布對結論信賴度的影響、解讀限制（2-4 句）"');
      lines.push('}');
      lines.push('');
      lines.push('注意：');
      lines.push('- questionBreakdown 要涵蓋每一題（有作答的題目）');
      lines.push('- crossFindings 只在資料真的呈現關聯時才寫，沒有就回空陣列，禁止臆測');
      lines.push('- methodology 必須誠實反映樣本量大小與品質對信賴度的影響');
      lines.push('- 全程不要編造數字或事實，所有結論須可由上方統計推得');
    } else {
      lines.push('請回傳 JSON，格式為：');
      lines.push('{');
      lines.push('  "summary": "1-2 句話的整體洞察",');
      lines.push('  "keyFindings": ["主要發現 1（含短引述）", "主要發現 2（含短引述）", "..."],');
      lines.push('  "concerns": ["資料品質/偏差注意事項"],');
      lines.push('  "recommendations": ["後續可行動的建議"]');
      lines.push('}');
      lines.push('');
      lines.push('注意：');
      lines.push('- 樣本數 < 30 時 concerns 必須提及樣本量小');
      lines.push('- recommendations 要具體可執行（例如「追加 X 題以驗證 Y」）');
      lines.push('- 不要編造數字或事實');
    }

    return lines.join('\n');
  }

  // ─── 輔助方法 ────────────────────────────────────────────────────────────

  private translateType(t: string): string {
    return ({
      single_choice: '單選題',
      multiple_choice: '多選題',
      text: '開放題',
      rating: '評分題',
      matrix: '矩陣題',
    } as Record<string, string>)[t] ?? t;
  }

  private parseJson(raw: string): Record<string, unknown> {
    // LLM 偶爾會包 ``` 或前綴雜訊，盡力撈出 { … }
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('LLM 回應沒有 JSON');
    return JSON.parse(cleaned.slice(start, end + 1));
  }

  private toArray(v: unknown): string[] {
    if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
    if (typeof v === 'string' && v.trim()) return [v.trim()];
    return [];
  }

  private withEvidenceQuotes(
    findings: string[],
    stats: SurveyStatsInput,
  ): string[] {
    if (findings.length === 0) return findings;
    const quotePool = stats.questionStats
      .flatMap((q) => q.sampleTexts ?? [])
      .map((text) => text?.trim())
      .filter((text): text is string => Boolean(text))
      .map((text) => this.normalizeQuote(text));
    if (quotePool.length === 0) return findings;

    // Never assign quotes by response order or use anecdotes to support numerical claims.
    return findings.map((finding) => {
      if (/["「“『0-9%％]/.test(finding)) return finding;
      const terms = [
        ...Array.from(finding.matchAll(/(?=(\p{Script=Han}{2}))/gu), match => match[1]),
        ...Array.from(finding.toLowerCase().matchAll(/(?=\b([a-z]{4,} [a-z]{4,})\b)/g), match => match[1]),
      ];
      const quote = quotePool.find(text =>
        terms.some(term => text.slice(0, 60).toLowerCase().includes(term)),
      );
      return quote ? `${finding} (quote: "${quote.slice(0, 60)}")` : finding;
    });
  }

  private normalizeQuote(text: string): string {
    return text.replace(/\s+/g, ' ').replace(/"/g, '').trim();
  }

  private fallback(
    stats: SurveyStatsInput,
    reasonNote: string,
    reportType: ReportType = 'simple',
  ): SurveyInsights {
    const findings: string[] = [];
    const breakdown: Array<{ question: string; insight: string }> = [];
    stats.questionStats.forEach((q) => {
      let qInsight = '';
      // 多選可一人多票，與圖表及模型提示一致，以本題實際作答人數為分母。
      if (q.optionCounts?.length && q.totalAnswers > 0) {
        const top = q.optionCounts.reduce((best, o) => o.count > best.count ? o : best);
        if (top.count > 0) {
          const pct = Math.round((top.count / q.totalAnswers) * 100);
          const finding = `最多人選「${top.label}」（${pct}%）`;
          findings.push(`「${q.title}」${finding}`);
          qInsight = `${finding}，共 ${q.totalAnswers} 人作答`;
        }
      }
      const numeric = numericSummary(q);
      if (numeric) {
        findings.push(`「${q.title}」${numeric}`);
        qInsight = `${numeric}（${q.totalAnswers} 人作答）`;
      }
      const temporal = temporalLabel(q);
      if (temporal && q.totalAnswers > 0) {
        qInsight = `${temporal}共 ${q.totalAnswers} 人作答`;
        findings.push(`「${q.title}」${qInsight}`);
      }
      if (q.type === 'matrix' && q.totalAnswers > 0 && q.matrixRows?.length) {
        const rows = q.matrixRows.filter(row => row.answered > 0);
        const summary = `${q.multiple ? '複選' : '單選'}矩陣共 ${q.totalAnswers} 人作答，${q.matrixRows.length} 列中有 ${rows.length} 列收到回答`;
        findings.push(`「${q.title}」${summary}`);
        if (reportType === 'detailed') {
          const details = rows.slice(0, 12).map(row => {
            const choices = row.cells.filter(cell => cell.count > 0);
            const counts = choices.slice(0, 12).map(cell => `「${cell.label}」${cell.count} 人`).join('、');
            const more = choices.length > 12 ? `，另有 ${choices.length - 12} 個選項未列出` : '';
            return `「${row.label}」${row.answered} 人作答，${counts}${more}`;
          });
          if (rows.length > 12) details.push(`另有 ${rows.length - 12} 列未列出`);
          qInsight = summary + (q.multiple ? '，同一人可勾選多項' : '') + '。' + details.join('。');
        }
      }
      if (q.npsScore != null) {
        qInsight = '淨推薦值 NPS ' + q.npsScore + '（' + q.totalAnswers + ' 人作答）';
        findings.push('「' + q.title + '」' + qInsight);
      } else if (typeof q.averageRating === 'number') {
        findings.push(`「${q.title}」平均分 ${q.averageRating.toFixed(1)} / ${q.ratingMax ?? 5}`);
        qInsight = `平均分 ${q.averageRating.toFixed(1)} / ${q.ratingMax ?? 5}（${q.totalAnswers} 人評分）`;
      }
      // 文字題：列出第一個有效回答
      if (q.sampleTexts && q.sampleTexts.length > 0) {
        const first = q.sampleTexts.find((t) => t && t.trim());
        if (first) {
          findings.push(`「${q.title}」收到開放回答（樣本："${String(first).slice(0, 30)}..."）`);
          qInsight = `收到 ${q.totalAnswers} 則開放回答，需人工或 AI 進一步歸納主題`;
        }
      }
      if (qInsight) breakdown.push({ question: q.title, insight: qInsight });
    });

    const concerns: string[] = [];
    if (stats.totalResponses < 30) {
      concerns.push('樣本數偏少（< 30），洞察僅供參考，建議擴大樣本後重新分析');
    }
    if (findings.length === 0) {
      concerns.push('尚無有效作答可分析，請等待更多受試者填答');
    }

    const base: SurveyInsights = {
      reportType,
      fallbackReason: stats.totalResponses < 3 ? 'low_sample' : 'unavailable',
      summary: reasonNote,
      keyFindings: findings.slice(0, reportType === 'detailed' ? 10 : 6),
      concerns,
      recommendations: [
        stats.totalResponses < 30
          ? '推廣問卷或調整目標受眾以累積更多樣本'
          : '可考慮做交叉分析（例如年齡 × 滿意度）發掘細部模式',
        stats.totalResponses < 3
          ? '累積至少 3 份有效填答後再重新生成報告'
          : 'AI 服務恢復後重新點擊「重新生成」可取得完整分析',
      ],
      sampleSize: stats.totalResponses,
      generatedAt: new Date().toISOString(),
    };

    if (reportType === 'detailed') {
      base.questionBreakdown = breakdown.slice(0, 30);
      base.crossFindings = [];
      const q = stats.qualityDistribution;
      base.methodology =
        `本報告依現有回答計算基本統計，未使用 AI 模型。樣本數 ${stats.totalResponses} 份` +
        (q && q.total > 0 && q.avgScore !== null ? `，平均品質分 ${q.avgScore}` : '') +
        (stats.totalResponses < 30 ? '，樣本量偏小、結論代表性有限。' : '。') +
        (stats.totalResponses < 3 ? '' : ' AI 恢復後重新生成可取得完整詳細分析。');
    }

    return base;
  }
}
