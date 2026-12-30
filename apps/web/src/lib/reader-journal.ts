const milestones = [
  [0, '好奇旅人'],
  [1, '初筆填答者'],
  [5, '靈感採集員'],
  [10, '觀點收藏家'],
  [30, '調查達人'],
  [100, '百卷大師'],
] as const;
export function achievement(n: number) {
  const next = milestones.findIndex(([count]) => n < count);
  return {
    title: milestones[next < 0 ? milestones.length - 1 : Math.max(0, next - 1)][1],
    next: milestones[next] ?? null,
  };
}
export function credited(row: {
  cardPrize?: { amount: number } | null;
  creditedPoints?: number | null;
  rewardStatus?: string | null;
}) {
  const value = Number(row.creditedPoints);
  const extra = row.cardPrize?.amount ?? 0;
  return (
    (Number.isSafeInteger(extra) && extra > 0 ? extra : 0) +
    (row.rewardStatus !== 'held' && Number.isSafeInteger(value) && value > 0 ? value : 0)
  );
}
