import type { AvailableSurvey } from '@/hooks/use-responses';

type Task = Pick<AvailableSurvey, 'isBrandSurvey' | 'couponTitle' | 'category'>;

// The category filter belongs to the regular tab. Keep brand surveys visible across category changes.
export function groupTasks<T extends Task>(surveys: readonly T[]) {
  const regular: T[] = [];
  const brandSurveys: T[] = [];
  const catCounts: Record<string, number> = Object.create(null);
  for (const survey of surveys) {
    if (survey.isBrandSurvey && survey.couponTitle) {
      brandSurveys.push(survey);
    } else {
      regular.push(survey);
      const category = survey.category || 'uncategorized';
      catCounts[category] = (catCounts[category] ?? 0) + 1;
    }
  }
  return { regular, brandSurveys, catCounts };
}
