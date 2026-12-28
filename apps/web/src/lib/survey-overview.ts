type Row = { status: string; type?: string; targetCount: number; completedCount: number };

export type SurveyOverview = {
  published: number;
  drafts: number;
  total: number;
  progress: number | null;
};

const PROGRESS_STATUSES = new Set(['published', 'paused', 'closed']);

const isSafe = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);

export function goalPercent(completed: number, target: number): number | null {
  if (!isSafe(target) || target <= 0) return null;
  if (!isSafe(completed) || completed < 0) return 0;
  return completed >= target ? 100 : Math.min(99, Math.round((completed / target) * 100));
}

export function surveyOverview(rows: readonly Row[]): SurveyOverview {
  let published = 0;
  let drafts = 0;
  let total = 0;
  let done = 0;
  let targetSum = 0;

  for (const row of rows) {
    if (row.status === 'published') published += 1;
    if (row.status === 'draft') drafts += 1;

    const completed = isSafe(row.completedCount) && row.completedCount >= 0 ? row.completedCount : 0;
    total += completed;

    const target = row.targetCount;
    if (PROGRESS_STATUSES.has(row.status) && row.type !== 'mutual' && isSafe(target) && target > 0) {
      done += Math.min(completed, target);
      targetSum += target;
    }
  }

  return { published, drafts, total, progress: goalPercent(done, targetSum) };
}
