import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { HOLISTIC_JUDGE, resolvePrompt } from '../ai-audit/prompts';
import {
  comparisonVersion,
  revision,
  batchSize,
  deck,
  metrics,
  publicCase,
  type Verdict,
} from '../admin/calibration-cases';
import { SURVEY_MODELS, type SurveyModel } from './survey-models';

export const cohort = [revision, comparisonVersion, resolvePrompt(HOLISTIC_JUDGE).version].join('-');
export type Group = {
  model: string;
  batch: number;
  results: Array<{ n: number; verdict: Verdict; confidence: number }> | null;
};
export function compareShared(rows: Group[]) {
  const groups = SURVEY_MODELS.map(
    (model) =>
      new Map(
        rows
          .filter(
            (b) =>
              b.model === model &&
              b.results?.length === batchSize &&
              b.batch >= 0 &&
              b.batch < deck.length / batchSize &&
              new Set(b.results.map((r) => r.n)).size === batchSize &&
              b.results.every((r) => Number.isInteger(r.n) && r.n > 0 && r.n <= batchSize),
          )
          .map((b) => [b.batch, b.results!]),
      ),
  );
  const shared = [...groups[0].keys()].filter((b) => groups[1].has(b)).sort((a, b) => a - b);
  const models = groups.map((g, i) => {
    const observations = shared.flatMap((b) =>
      g.get(b)!.map((r) => {
        const sample = deck[b * batchSize + r.n - 1];
        return { sample, label: sample.label, verdict: r.verdict };
      }),
    );
    const counts = metrics(observations);
    const misses = observations.filter(
      (o) => o.verdict !== 'suspicious' && (o.verdict === 'passed') !== (o.label === 'valid'),
    );
    // Show only synthetic examples, never expose unlabelled answers from a real submission.
    return {
      model: SURVEY_MODELS[i],
      ...counts,
      errors: misses.map(({ sample, verdict }) => ({
        id: sample.id,
        ...publicCase(sample),
        verdict,
        label: sample.label,
      })),
    };
  });
  const size = shared.length * batchSize;
  const cost = (s: (typeof models)[number]) => 2 * s.falseReject + s.falsePass + s.manual * 0.25;
  const eligible = models.filter((m) => m.valid >= 50 && m.invalid >= 50 && m.manual <= size * 0.2);
  const preferred = [...eligible].sort((a, b) => cost(a) - cost(b))[0]?.model;
  return { size, models, preferred: preferred ?? null };
}

type Traffic = { task: string; model: string; n: number; failures: number; ms: number };
export function chooseForTask(rows: Traffic[], task: string, fallback: SurveyModel) {
  const candidates = rows.filter(
    (r) => r.task === task && r.n >= 5 && SURVEY_MODELS.some((m) => m === r.model),
  );
  if (candidates.length !== 2) return fallback;
  return candidates.sort(
    (a, b) => a.failures / a.n - b.failures / b.n || a.ms - b.ms || a.model.localeCompare(b.model),
  )[0].model as SurveyModel;
}

// Global aggregate only. Never send text, reviewer identity or account data to the selector.
export async function taskModels(db: AppDb) {
  const [left, right] = SURVEY_MODELS;
  const results = await db
    .execute<Group & Record<string, unknown>>(
      sql`
    SELECT model,batch,results FROM calibration_batches WHERE revision=${cohort}
    AND model IN (${left},${right}) AND results IS NOT NULL`,
    )
    .catch(() => ({ rows: [] }));
  const comparison = compareShared(results.rows);
  const perf = await db
    .execute<Traffic & Record<string, unknown>>(
      sql`
    SELECT CASE WHEN prompt_key IN ('survey-insights','survey-insights-aggregate','statistics-interpretation') THEN 'analysis'
      WHEN prompt_key IN ('pre-review','attention-check') THEN 'check' ELSE 'draft' END AS task,
      model,count(*)::int AS n,count(error_kind)::int AS failures,
      coalesce(avg(latency_ms) FILTER(WHERE error_kind IS NULL),999999)::int AS ms
    FROM zai_call_log WHERE NOT cache_hit AND created_at>now()-interval '7 days'
      AND model IN (${left},${right}) AND prompt_key IN ('survey-insights','survey-insights-aggregate','statistics-interpretation',
        'pre-review','attention-check','surveys.ai_draft','surveys.question_regen','surveys.improve')
    GROUP BY 1,2`,
    )
    .catch(() => ({ rows: [] }));
  return {
    review: comparison.preferred ?? left,
    draft: chooseForTask(perf.rows, 'draft', left),
    analysis: chooseForTask(perf.rows, 'analysis', left),
    check: chooseForTask(perf.rows, 'check', left),
  };
}
