import { metrics, type Observation } from './calibration-cases';
import { reviewPolicy } from '../responses/review-risk';
import type { validatePairs } from './review-validation';

type ReviewedRow = Omit<Observation, 'label'> & {
  label: Observation['label'] | null;
  policy: string | null;
  spot?: Observation['label'] | null;
  pending: boolean;
  count: number;
};

// Reviewers and appellants are a selected group. Report the live automatic
// share on the entire policy cohort, never on the appeals queue alone.
export function readiness(validation: ReturnType<typeof validatePairs>, rows: ReviewedRow[]) {
  const current = rows.filter((r) => r.policy === reviewPolicy);
  const count = (selected: ReviewedRow[]) => selected.reduce((sum, r) => sum + r.count, 0);
  const total = count(current);
  const automatic = count(current.filter((r) => r.verdict !== 'suspicious'));
  const pending = count(current.filter((r) => r.pending));
  const sampled = count(current.filter((r) => r.spot && r.spot !== 'uncertain' && !r.pending));
  const deferred = count(current.filter((r) => r.spot === 'uncertain'));
  const adjudicated = current.flatMap((r) => {
    // A pending appeal suppresses all labels. The final resolution overrides
    // a spot check for the same submission and cannot count it twice.
    const label = r.label ?? r.spot;
    return label && label !== 'uncertain' && !r.pending ? [{ ...r, label }] : [];
  });
  const stats = metrics(adjudicated);
  const reviewedAuto = stats.valid + stats.invalid - stats.manual;
  const automaticLabels = metrics(adjudicated.filter((r) => r.verdict !== 'suspicious'));
  const minimum = 50;
  const hasBoth = ['passed', 'rejected'].every((v) =>
    adjudicated.some((r) => r.verdict === v && r.count > 0),
  );
  const issues: string[] = [];
  if (validation.common !== validation.total) issues.push('兩款模型尚未完成同一批獨立驗證');
  else if (!validation.met) issues.push('獨立驗證未達標');
  if (validation.reviewed.valid + validation.reviewed.invalid !== validation.total)
    issues.push('獨立案例尚未全部取得明確人工標籤及雙模型結果');
  else if (!validation.humanMet) issues.push('雙模型與人工盲評的比對未達標');
  if (automaticLabels.valid < minimum || automaticLabels.invalid < minimum || !hasBoth)
    issues.push('自動通過和退件都要有人複核，且人工認定正常、異常各至少 50 筆');
  else if (
    stats.falseReject * 100 >= 2 * automaticLabels.valid ||
    stats.falsePass * 100 >= 5 * automaticLabels.invalid ||
    100 * (reviewedAuto - stats.falseReject - stats.falsePass) < 97 * reviewedAuto
  )
    issues.push('經人工核對的實際誤判率或準確率未達標');
  if (total && automatic < total * 0.8) issues.push('本版 AI 自動判定占比低於 80%');
  if (pending) issues.push('仍有申訴待結案');
  return {
    policy: reviewPolicy,
    total,
    automatic,
    stats,
    pending,
    sampled,
    deferred,
    automaticLabels,
    issues,
    eligibleForReview: issues.length === 0,
  };
}
