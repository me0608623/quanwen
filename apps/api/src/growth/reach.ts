export function reach(
  rows: readonly { views: number; open: number }[],
): { surveys: number; underserved: number; topShare: number | null; alert: boolean } | null {
  const kept = rows.filter(
    r => Number.isSafeInteger(r.open) && r.open > 0 && Number.isSafeInteger(r.views) && r.views >= 0,
  );
  if (kept.length < 5) return null;
  const views = kept.map(r => r.views);
  const total = views.reduce((a, b) => a + b, 0);
  const underserved = views.filter(v => v < 5).length;
  const topViews = [...views].sort((a, b) => b - a).slice(0, Math.ceil(views.length / 5)).reduce((a, b) => a + b, 0);
  const topShare = total > 0 ? topViews / total : null;
  const alert = total >= 30 && topShare !== null && topShare >= 0.6 && underserved >= 2;
  return { surveys: kept.length, underserved, topShare, alert };
}
