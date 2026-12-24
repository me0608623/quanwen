import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import type { Group } from '../ai/task-policy';
import { engines, type Label } from './calibration-cases';
import { upperRisk } from './quality-bound';
import { readiness } from './calibration-readiness';
import { decisionMetrics, type DecisionCounts } from './decision-metrics';
import { validation, validatePairs } from './review-validation';
import { blindVersion, reviewRows, validationVersion } from './review-source';

// Read-only: never start an evaluation or send a live answer to a provider.
export async function qualityOverview(db: AppDb) {
  try {
    const blind = (await db.execute<{ sample: number; label: Label }>(sql`
      SELECT sample,label FROM calibration_labels WHERE revision=${blindVersion}
      AND sample BETWEEN 1 AND ${validation.length}`)).rows;
    const batches = (await db.execute<Group>(sql`
      SELECT model,batch,results FROM calibration_batches
      WHERE revision=${validationVersion} AND model IN (${engines[0]},${engines[1]})
        AND results IS NOT NULL`)).rows;
    const independent = validatePairs(batches, new Map(blind.map(r => [r.sample, r.label])));
    const rows = await reviewRows(db);
    const gate = readiness(independent, rows);
    // Real reviewed automatic decisions only. An incomplete or small cohort
    // cannot be certified by adding synthetic samples to its denominator.
    const bound = upperRisk(gate.automaticLabels.falseReject, gate.automaticLabels.valid);
    const issues = [...gate.issues];
    if (bound === null || bound >= 0.03) {
      issues.push('已複核自動判定的誤退率上限仍未低於 3%，請繼續獨立抽查。');
    }
    const resolved = rows.filter(r => r.policy === gate.policy && r.appeal && !r.pending);
    function panel(counts: DecisionCounts) {
      return { n: counts.valid + counts.invalid, ...decisionMetrics(counts) };
    }
    return {
      total: independent.total, common: independent.common,
      comparison: [
        { name: engines[0], ...panel(independent.comparator) },
        { name: engines[1], ...panel(independent.primary) },
        { name: '雙模型複核', ...panel(independent.paired) },
      ],
      blind: panel(independent.reviewed),
      reviewed: gate.stats.valid + gate.stats.invalid >= 5 ? panel(gate.stats) : null,
      pending: gate.pending,
      resolved: resolved.reduce((n, r) => n + r.count, 0),
      riskUpper: gate.automaticLabels.valid >= 5 ? bound : null,
      issues,
      eligible: gate.eligibleForReview && issues.length === 0,
    };
  } catch {
    // An unavailable audit schema must not hide the rest of the owner panel.
    return null;
  }
}
