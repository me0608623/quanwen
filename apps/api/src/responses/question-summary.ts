import { priceSensitivity } from './price-sensitivity';
import { metricLabels, parseVector } from '../../../../packages/shared-types/survey-fields';
import { meanEstimate, proportionInterval } from '../analytics/uncertainty';
import { scaleBounds } from '../surveys/scale';
import { redactPii } from '../surveys/analysis/anonymizer';
import { matrixStats } from './matrix-stats';
import { privateField, redactExportAnswer } from './redact-export-answer';

type Answer = { ratingValue: number | null; selectedOptionIds: unknown; textAnswer: string | null };
type Option = { id: string; label: string; sortOrder: number };
type Question = { type: string; title: string; config: unknown };
const binary = [
  { id: 'yes', label: '是' },
  { id: 'no', label: '否' },
];

export function describeValues(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const mean = sorted.reduce((s, x) => s + x, 0) / count;
  const median = (sorted[Math.floor((count - 1) / 2)] + sorted[Math.floor(count / 2)]) / 2;
  const stddev = Math.sqrt(sorted.reduce((s, x) => s + (x - mean) ** 2, 0) / count);
  if (![mean, median, stddev].every(Number.isFinite)) return null;
  const freq = new Map<number, number>();
  for (const x of sorted) freq.set(x, (freq.get(x) ?? 0) + 1);
  let maxFrequency = 0;
  for (const n of freq.values()) maxFrequency = Math.max(maxFrequency, n);
  const modes = maxFrequency < 2 ? [] : [...freq.keys()].filter((x) => freq.get(x) === maxFrequency);
  return { count, mean, median, min: sorted[0], max: sorted[count - 1], stddev, modes };
}

type Summary = {
  metrics?: Array<{label:string; mean:number; median:number; min:number; max:number}>;
  totalAnswers: number;
  estimate?: ReturnType<typeof meanEstimate>;
  intervals?: Array<ReturnType<typeof proportionInterval>>;
  variant?: unknown;
  sampleTexts?: string[];
  optionCounts?: { optionId: string; label: string; count: number; meanRank?: number; points?: number }[];
  descriptive?: ReturnType<typeof describeValues>;
  priceSensitivity?: ReturnType<typeof priceSensitivity>;
  npsGroups?: { promoters: number; passives: number; detractors: number };
  npsScore?: number | null;
  ratingMin?: number;
  ratingMax?: number;
  averageRating?: number | null;
  ratingBuckets?: { value: number; count: number }[];
  matrixRows?: ReturnType<typeof matrixStats>['matrixRows'];
  multiple?: boolean;
};

// One source of counts for the dashboard, insights and report exports.
export function questionSummary(q: Question, answers: Answer[], options: Option[]): Summary {
  const cfg = (q.config ?? {}) as Record<string, unknown>;
  if (cfg.variant === 'attachment') return {variant:cfg.variant,totalAnswers:answers.filter(a=>!!a.textAnswer?.trim()).length};
  const metrics = metricLabels(cfg);
  if (metrics.length) {
    const rows = answers.flatMap(a=>{const values=parseVector(cfg,a.textAnswer); return values?[values]:[];});
    if (!rows.length || privateField(q)) return {variant:cfg.variant,totalAnswers:rows.length,metrics:[]};
    return {variant:cfg.variant,totalAnswers:rows.length,
      ...(cfg.variant === 'price' && {priceSensitivity: priceSensitivity(rows)}),
      metrics:
      metrics.map((label,i)=>{
        const {mean,median,min,max}=describeValues(rows.map(row=>row[i]))!;
        return {label:redactPii(label),mean,median,min,max};
      })};
  }
  if (q.type === 'matrix') return matrixStats(cfg, answers);
  if (q.type === 'single_choice' || q.type === 'multiple_choice') {
    const ranking = cfg.variant === 'ranking';
    const labels =
      q.type === 'single_choice' && cfg.variant === 'yes_no'
        ? binary
        : [...options].sort((a, b) => a.sortOrder - b.sortOrder);
    const counts = new Map(labels.map((o) => [o.id, 0]));
    const rankSums = new Map<string, number>();
    let totalAnswers = 0;
    for (const { selectedOptionIds: ids } of answers) {
      if (!Array.isArray(ids) || !ids.length) continue;
      const chosen = new Set<string>(ids);
      if (q.type === 'single_choice' && ids.length !== 1) continue;
      if (ranking && (chosen.size !== labels.length || ids.length !== labels.length)) continue;
      if (ids.some((id) => !counts.has(id))) continue;
      totalAnswers++;
      if (ranking) {
        ids.forEach((id, i) => rankSums.set(id, (rankSums.get(id) ?? 0) + i + 1));
      }
      for (const id of ranking ? [ids[0]] : chosen) counts.set(id, counts.get(id)! + 1);
    }
    const optionCounts = labels.map((o) => {
      const count = counts.get(o.id)!;
      const rankSum = rankSums.get(o.id) ?? 0;
      return {
        optionId: o.id,
        label: redactPii(o.label),
        count,
        ...(ranking && totalAnswers > 0
          ? {
              meanRank: rankSum / totalAnswers,
              points: (labels.length + 1) * totalAnswers - rankSum,
            }
          : {}),
      };
    });
    return { totalAnswers, variant: cfg.variant, optionCounts, intervals:optionCounts.map(o=>proportionInterval(o.count,totalAnswers)) };
  }
  if (q.type === 'rating') {
    const { min: ratingMin, max: ratingMax, step } = scaleBounds(cfg);
    const ratings = answers
      .map((a) => a.ratingValue)
      .filter(
        (v): v is number => v !== null && v >= ratingMin && v <= ratingMax && (v - ratingMin) % step === 0,
      );
    const ratingBuckets = Array.from({ length: (ratingMax - ratingMin) / step + 1 }, (_, i) => ({
      value: ratingMin + i * step,
      count: 0,
    }));
    for (const value of ratings) ratingBuckets[(value - ratingMin) / step].count++;
    const descriptive = describeValues(ratings);
    const npsGroups = cfg.variant === 'nps' ? {
      promoters: ratings.filter(v => v >= 9).length,
      passives: ratings.filter(v => v === 7 || v === 8).length,
      detractors: ratings.filter(v => v <= 6).length,
    } : undefined;
    return {
      totalAnswers: ratings.length,
      estimate: meanEstimate(ratings),
      ...(npsGroups && { npsGroups, npsScore: ratings.length
        ? Math.round(100 * (npsGroups.promoters - npsGroups.detractors) / ratings.length)
        : null }),
      variant: cfg.variant,
      averageRating: descriptive?.mean ?? null,
      ratingMin,
      ratingMax,
      ratingBuckets,
      descriptive,
    };
  }
  const texts = answers
    .map((a) => a.textAnswer)
    .filter((v): v is string => !!v?.trim())
    .map((v) => redactExportAnswer(v, q));
  if (cfg.inputType === 'numeric' && !privateField(q)) {
    // Only aggregate after redaction. Do not reinterpret masked phone numbers as data.
    const numbers = texts.filter((t) => t.trim() !== '' && Number.isFinite(Number(t))).map(Number);
    return { totalAnswers: numbers.length, variant: 'numeric', descriptive: describeValues(numbers),estimate:meanEstimate(numbers) };
  }
  const variant = cfg.inputType === 'date' || cfg.inputType === 'time' ? cfg.inputType : undefined;
  return { totalAnswers: texts.length, variant, sampleTexts: texts.slice(0, 20) };
}
