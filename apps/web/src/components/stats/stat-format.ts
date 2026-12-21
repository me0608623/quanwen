export function percentage(count: number, total: number) {
  return total ? Number(((count * 100) / total).toFixed(1)) + '%' : '—';
}

export function probability(p: number) {
  if (p < 0.0001) return 'p < 0.0001';
  if (p < 0.05 && p >= 0.04995) return '0.0499 < p < 0.05';
  if (p > 0.05 && p < 0.05005) return '0.05 < p < 0.0501';
  return 'p = ' + Number(p.toFixed(4));
}
