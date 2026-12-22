import { EigenvalueDecomposition, Matrix } from 'ml-matrix';
import { invertMatrix, logGamma, tDistTwoTailedP } from './stats-math';

// Integrate both tails over the chi-distributed residual norm. Center the
// log density at its mode to avoid overflow even for large planned samples.
function normal(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail =
    (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x < 0 ? tail : 1 - tail;
}
export function twoGroupPower(n: number, d: number) {
  const df = 2 * n - 2;
  let lo = 0,
    hi = 10;
  for (let j = 0; j < 38; j++) {
    const mid = (hi + lo) / 2;
    if (tDistTwoTailedP(mid, df) > 0.05) lo = mid;
    else hi = mid;
  }
  const mode = Math.sqrt(df - 1),
    start = Math.max(0, mode - 10),
    delta = d * Math.sqrt(n / 2);
  let sum = 0,
    weight = 0;
  for (let j = 0; j <= 512; j++) {
    const u = start + ((mode + 10 - start) * j) / 512;
    if (u === 0) continue;
    const w =
      (j === 0 || j === 512 ? 1 : j % 2 ? 4 : 2) *
      Math.exp((df - 1) * Math.log(u / mode) - (u * u - mode * mode) / 2);
    const limit = (hi * u) / Math.sqrt(df);
    sum += w * (normal(delta - limit) + normal(-delta - limit));
    weight += w;
  }
  return sum / weight;
}
export function planPower(n: number, d: number, goal: number) {
  let lo = 2,
    hi = 100000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (twoGroupPower(mid, d) < goal) lo = mid + 1;
    else hi = mid;
  }
  return { power: twoGroupPower(n, d), minimum: twoGroupPower(lo, d) >= goal ? lo : null };
}

// Regularized upper incomplete gamma. Evaluate the small tail directly.
export function chiTail(stat: number, df: number) {
  const a = df / 2,
    x = stat / 2;
  if (x <= 0) return 1;
  const term = Math.exp(-x + a * Math.log(x) - logGamma(a));
  if (x < a + 1) {
    let step = 1 / a,
      total = step;
    for (let i = 1; i <= 500; i++) {
      step *= x / (a + i);
      total += step;
      if (step < 1e-14 * total) break;
    }
    return Math.max(0, 1 - total * term);
  }
  let b = x + 1 - a,
    c = 1e300,
    d = 1 / b,
    h = d;
  for (let i = 1; i <= 500; i++) {
    b += 2;
    const k = i * (a - i);
    d = 1 / (b + k * d);
    c = b + k / c;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return Math.min(1, term * h);
}
const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0);
const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
function eigen(r: number[][]) {
  const ev = new EigenvalueDecomposition(new Matrix(r), { assumeSymmetric: true });
  return ev.realEigenvalues
    .map((value, i) => ({ value, vector: ev.eigenvectorMatrix.getColumn(i) }))
    .sort((a, b) => b.value - a.value);
}
// Orthogonal varimax without row normalization, using pairwise Givens rotations.
function rotate(rows: number[][]) {
  const k = rows[0].length;
  for (let sweep = 0; sweep < 100; sweep++) {
    let max = 0;
    for (let a = 0; a < k; a++)
      for (let b = a + 1; b < k; b++) {
        const u = rows.map((r) => r[a] ** 2 - r[b] ** 2),
          v = rows.map((r) => 2 * r[a] * r[b]);
        const U = mean(u),
          V = mean(v);
        const angle =
          0.25 *
          Math.atan2(2 * (dot(u, v) - u.length * U * V), dot(u, u) - dot(v, v) - u.length * (U * U - V * V));
        const c = Math.cos(angle),
          s = Math.sin(angle);
        for (const row of rows) [row[a], row[b]] = [c * row[a] + s * row[b], c * row[b] - s * row[a]];
        max = Math.max(max, Math.abs(angle));
      }
    if (max < 1e-7) break;
  }
  for (let a = 0; a < k; a++) {
    const largest = rows.reduce((l, r) => (Math.abs(r[a]) > Math.abs(l) ? r[a] : l), 0);
    if (largest < 0) for (const row of rows) row[a] *= -1;
  }
}
export type FactorResult = {
  warning: string;
  kmo?: number;
  bartlett?: { chi2: number; df: number; p: number };
  eigenvalues?: number[];
  loadings?: number[][];
  communalities?: number[];
  explained?: number[];
};
export function analyzeFactors(rows: number[][], p: number): FactorResult {
  const n = rows.length;
  if (p < 3 || p > 25) return { warning: '請選擇 3 至 25 道同一研究主題的評分題。' };
  if (n <= p) return { warning: '完整樣本數須大於題數。' };
  const cols = Array.from({ length: p }, (_, j) => {
    const x = rows.map((r) => r[j]),
      m = mean(x),
      z = x.map((v) => v - m),
      norm = Math.sqrt(dot(z, z));
    return norm > 1e-10 && Number.isFinite(norm) ? z.map((v) => v / norm) : [];
  });
  if (cols.some((col) => !col.length)) return { warning: '題目無變異或有無效值，請調整題組。' };
  const r = cols.map((x) => cols.map((y) => dot(x, y)));
  const eigenvalues = eigen(r).map((x) => x.value);
  const inv = invertMatrix(r);
  if (!inv || eigenvalues[p - 1] < 1e-8) return { warning: '相關矩陣接近奇異，請排除重複或完全共線的題目。' };
  let raw = 0,
    partial = 0;
  for (let i = 0; i < p; i++)
    for (let j = 0; j < i; j++) {
      raw += r[i][j] ** 2;
      partial += inv[i][j] ** 2 / (inv[i][i] * inv[j][j]);
    }
  if (raw < 1e-12) return { warning: '題目間沒有可分析的相關。' };
  const kmo = raw / (raw + partial),
    df = (p * (p - 1)) / 2;
  const chi2 = -(n - 1 - (2 * p + 5) / 6) * eigenvalues.reduce((s, x) => s + Math.log(x), 0);
  const bartlett = { chi2, df, p: chiTail(chi2, df) };
  const result = { kmo, bartlett, eigenvalues };
  if (kmo < 0.5 || bartlett.p >= 0.05)
    return { ...result, warning: 'KMO 低於 0.5 或球形檢定未達顯著，暫不萃取因素。' };
  const warnings: string[] = [];
  if (kmo < 0.6 || n < 5 * p) warnings.push('樣本或取樣適切性偏低，僅供探索。');
  const k = eigenvalues.filter((x) => x > 1 + 1e-8).length;
  if (k < 1 || k > 5 || (p - k) ** 2 < p + k)
    return { ...result, warning: '特徵值大於 1 的因素超出可估計範圍，請縮小題組。' };
  // Principal axis factoring, starting at squared multiple correlations.
  let h = inv.map((row, i) => 1 - 1 / row[i]);
  for (let iteration = 0; iteration < 150; iteration++) {
    const axes = eigen(r.map((row, i) => row.map((x, j) => (i === j ? h[i] : x)))).slice(0, k);
    if (axes.some((a) => a.value <= 0)) break;
    const loadings = h.map((_, i) => axes.map((a) => Math.sqrt(a.value) * a.vector[i]));
    const next = loadings.map((row) => dot(row, row));
    if (next.every((v, i) => Math.abs(v - h[i]) < 1e-6)) {
      if (next.some((v) => v > 1)) break;
      rotate(loadings);
      return {
        ...result,
        warning: warnings.join(''),
        loadings,
        communalities: next,
        explained: axes.map((_, j) => mean(loadings.map((row) => row[j] ** 2))),
      };
    }
    h = next;
  }
  return { ...result, warning: '主軸法未收斂或共同性超出範圍，請檢查樣本與高度相關的題目。' };
}
