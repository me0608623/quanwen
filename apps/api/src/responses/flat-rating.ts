type Group = { min: number; max: number; value: number; flat: boolean; ids: Map<string, number> };

export function flatRating(
  rows: readonly { id: string; min: number; max: number; value: number | null }[]
): boolean {
  const groups = new Map<string, Group>();
  for (const r of rows) {
    if (!r.id || r.value === null) continue;
    if (!Number.isFinite(r.min) || !Number.isFinite(r.max) || !Number.isFinite(r.value)) continue;
    if (r.min >= r.max || r.value < r.min || r.value > r.max) continue;
    const key = `${r.min}:${r.max}`;
    let g = groups.get(key);
    if (!g) {
      g = { min: r.min, max: r.max, value: r.value, flat: true, ids: new Map() };
      groups.set(key, g);
    }
    const seen = g.ids.get(r.id);
    if (seen === undefined) g.ids.set(r.id, r.value);
    else if (seen !== r.value) return false;
    if (r.value !== g.value) g.flat = false;
  }
  for (const g of groups.values()) {
    if (g.flat && g.ids.size >= 8 && g.value !== (g.min + g.max) / 2) return true;
  }
  return false;
}
