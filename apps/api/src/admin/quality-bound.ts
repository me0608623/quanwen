const Z = 1.6448536269514722;

export function upperRisk(errors: number, n: number): number | null {
  if (!Number.isSafeInteger(errors) || !Number.isSafeInteger(n)) return null;
  if (n <= 0 || errors < 0 || errors > n) return null;
  const p = errors / n;
  const z2 = Z * Z;
  const denom = 1 + z2 / n;
  const center = p + z2 / (2 * n);
  const margin = Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return Math.min(1, Math.max(0, (center + margin) / denom));
}
