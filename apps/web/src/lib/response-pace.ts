export const responsePace = (
  trend: { count: number }[],
  target: number,
  total: number,
): { remaining: number; week: number; days: number | null } | null => {
  const valid = (n: number) =>
    Number.isInteger(n) && n >= 0;
  if (!valid(target) || target <= 0 || !valid(total)) return null;
  if (trend.length < 8 || trend.some((d) => !valid(d.count))) return null;
  const week = trend.slice(-8, -1);
  const sum = week.reduce((a, d) => a + d.count, 0);
  const remaining = Math.max(0, target - total);
  const active = week.filter((d) => d.count > 0).length;
  return {
    remaining,
    week: sum,
    days:
      remaining === 0
        ? 0
        : sum < 7 || active < 3
          ? null
          : Math.ceil((remaining * 7) / sum),
  };
};

export const weakItems = (
  items: {
    eligibleCount?: number;
    totalAnswers: number;
    blankCount?: number;
    excludeFromInsights?: boolean;
  }[],
): { index: number; blank: number; eligible: number }[] =>
  items
    .map((item, index) => ({ item, index }))
    .filter(
      ({ item }) =>
        item.excludeFromInsights !== true &&
        item.eligibleCount !== undefined &&
        item.blankCount !== undefined &&
        Number.isInteger(item.eligibleCount) &&
        Number.isInteger(item.blankCount) &&
        Number.isInteger(item.totalAnswers) &&
        item.totalAnswers >= 0 &&
        item.eligibleCount >= 10 &&
        item.blankCount >= item.eligibleCount * 0.2 &&
        item.blankCount <= item.eligibleCount - item.totalAnswers,
    )
    .map(({ item, index }) => ({
      index,
      blank: item.blankCount as number,
      eligible: item.eligibleCount as number,
    }))
    .sort(
      (a, b) => b.blank / b.eligible - a.blank / a.eligible,
    )
    .slice(0, 3);
