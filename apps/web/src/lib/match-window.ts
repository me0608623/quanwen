import { estimateFillMinutes } from './fill-time';
type Offer = {
  id: string;
  category?: string | null;
  targetCount: number;
  completedCount: number;
  estimatedMinutes?: number | null;
  questionCount?: number | null;
};
export function fits(t: Offer, minutes: number) {
  if (!minutes) return true;
  const duration =
    t.estimatedMinutes ?? (t.questionCount && t.questionCount > 0 ? estimateFillMinutes(t.questionCount) : 0);
  return duration > 0 && duration <= minutes;
}
// Keep eligibility and server ranking intact as tie-breakers. Diversify the first page of suggestions.
export function fitOrder<T extends Offer>(rows: T[], marks: Record<string, string>) {
  const candidates = rows.map((row, index) => ({
    row,
    index,
    score:
      (marks[row.id] === 'later' ? 12 : marks[row.id] === 'saved' ? 8 : 0) +
      (row.targetCount > 0 && row.completedCount / row.targetCount < 0.25 ? 3 : 0) -
      Math.min(index, 60) / 5,
  }));
  const result: T[] = [];
  const seen = new Map<string, number>();
  while (candidates.length && result.length < 12) {
    const value = (i: number) =>
      candidates[i]!.score - 4 * (seen.get(candidates[i]!.row.category || '') ?? 0);
    let best = 0;
    for (let i = 1; i < candidates.length; i++) if (value(i) > value(best)) best = i;
    const { row } = candidates.splice(best, 1)[0]!;
    const key = row.category || '';
    seen.set(key, (seen.get(key) ?? 0) + 1);
    result.push(row);
  }
  return result.concat(candidates.map((r) => r.row));
}
