export function timeFit<T extends { id: string }>(
  tasks: readonly T[],
  minutes: (item: T) => number | null,
  budget: number
): { fits: T[]; next: number | null } {
  if (!Number.isFinite(budget) || budget <= 0) return { fits: [...tasks], next: null };
  const fits: T[] = [];
  let next: number | null = null;
  for (const task of tasks) {
    const m = minutes(task);
    if (m === null || !Number.isFinite(m) || m <= 0) continue;
    if (m <= budget) fits.push(task);
    else if (next === null || m < next) next = m;
  }
  return { fits, next };
}
