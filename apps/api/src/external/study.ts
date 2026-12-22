import { createHash } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { evidence, researchOptions } from './research-six';
import { z } from 'zod';
import type { AppDb } from '../db';
import { diagnostics, postStratify, reliabilityDetails } from './research-seven';
import { multipleLinearRegression, tDistTwoTailedP, welchTTest, oneWayAnova } from '../analytics/stats-math';
import { chiTail } from '../analytics/research-math';
import { report, type Summary } from './form-statistics';
import { loadSamples, summarize, type Cells, type StudyReport, type Scope } from './samples';
import { maskIdentifiers } from '../common/pii';

export const scopeInput = z.enum(['valid', 'matched', 'all']);
const ordinal = z.number().int().min(1).max(500);
export const studyInput = z
  .object({
    ...researchOptions,
    scope: scopeInput,
    benchmark: z
      .object({
        question: ordinal,
        outcome: ordinal.optional(),
        shares: z
          .array(z.number().min(0).max(100))
          .min(2)
          .max(100)
          .refine((xs) => Math.abs(xs.reduce((a, b) => a + b, 0) - 100) < 0.0001),
      })
      .strict()
      .optional(),
    x: ordinal.optional(),
    y: ordinal.optional(),
    reverse: z.array(ordinal).max(20).optional(),
    scales: z.array(ordinal).max(20).optional(),
  })
  .strict();
export type StudyInput = z.infer<typeof studyInput>;
export const scopeNames: Record<Scope, string> = {
  valid: '核對有效',
  matched: '券問媒合',
  all: '全部來源回覆',
};
const round = (v: number) => Number(v.toFixed(4));
const usable = (v: number[]) => v.length && v[0] >= 0;
type Q = StudyReport['questions'][number];
function chi(matrix: number[][], n: number) {
  const rows = matrix.map((row) => row.reduce((a, b) => a + b, 0)),
    cols = matrix[0].map((_, j) => matrix.reduce((sum, row) => sum + row[j], 0));
  const df = (rows.filter(Boolean).length - 1) * (cols.filter(Boolean).length - 1);
  if (!df) return null;
  let x = 0,
    sparse = false;
  matrix.forEach((row, i) =>
    row.forEach((v, j) => {
      const expected = (rows[i] * cols[j]) / n;
      if (!expected) return;
      if (expected < 5) sparse = true;
      x += (v - expected) ** 2 / expected;
    }),
  );
  return {
    stat: round(x),
    v: round(Math.sqrt(x / (n * Math.min(rows.filter(Boolean).length - 1, cols.filter(Boolean).length - 1)))),
    df,
    p: sparse ? null : chiTail(x, df),
    sparse,
  };
}
const value = (q: Q, idx: number) => Number(q.options[idx].label);
function crossTab(x: Q, y: Q, rows: Cells[]) {
  const matrix = x.options.map(() => y.options.map(() => 0));
  const groups = x.options.map(() => [] as number[]);
  const totals = x.options.map(() => 0);
  const points: number[][] = [];
  let n = 0;
  for (const row of rows) {
    const a = row[x.number - 1],
      b = row[y.number - 1];
    if (!usable(a) || !usable(b)) continue;
    n++;
    for (const i of a) {
      totals[i]++;
      for (const j of b) matrix[i][j]++;
      if (y.kind === 'scale') groups[i].push(value(y, b[0]));
    }
    if (x.kind === 'scale' && y.kind === 'scale') points.push([value(x, a[0]), value(y, b[0])]);
  }
  const multi = x.kind === 'multi' || y.kind === 'multi';
  const nonempty = groups.filter((g) => g.length);
  let r: number | null = null,
    p: number | null = null;
  if (points.length >= 3) {
    const mx = points.reduce((sum, v) => sum + v[0], 0) / n,
      my = points.reduce((sum, v) => sum + v[1], 0) / n;
    let xx = 0,
      yy = 0,
      xy = 0;
    for (const [a, b] of points) {
      xx += (a - mx) ** 2;
      yy += (b - my) ** 2;
      xy += (a - mx) * (b - my);
    }
    if (xx && yy) {
      r = Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)));
      p = Math.abs(r) === 1 ? 0 : tDistTwoTailedP(r * Math.sqrt((n - 2) / (1 - r * r)), n - 2);
      r = round(r);
    }
  }
  const canCompare = x.kind === 'single' && y.kind === 'scale' && nonempty.every((g) => g.length >= 2);
  return {
    x: x.number,
    y: y.number,
    n,
    matrix,
    totals,
    checks: diagnostics(x, y, groups, points),
    multi,
    chi: !multi && n && x.kind === 'single' && y.kind === 'single' ? chi(matrix, n) : null,
    means: groups.map((g) => (g.length ? round(g.reduce((a, b) => a + b, 0) / g.length) : null)),
    welch: canCompare && nonempty.length === 2 ? welchTTest(nonempty[0], nonempty[1]) : null,
    anova: canCompare && nonempty.length > 2 ? oneWayAnova(nonempty) : null,
    r,
    p,
    regression:
      r === null
        ? null
        : multipleLinearRegression(
            points.map((v) => [v[0]]),
            points.map((v) => v[1]),
          ),
  };
}
export function research(stats: StudyReport, rows: Cells[], input: StudyInput) {
  const cols = stats.questions.filter((q) => q.options.length);
  const x = input.x ? cols.find((q) => q.number === input.x) : cols[0];
  const y = input.y ? cols.find((q) => q.number === input.y) : cols.find((q) => q !== x);
  if ((input.x && !x) || (input.y && !y) || (x && x === y))
    throw new BadRequestException('請選兩道不同的選擇或量尺題。');
  const scaleIds = [...new Set(input.scales ?? [])];
  const scales = scaleIds.map((id) => cols.find((q) => q.number === id && q.kind === 'scale'));
  if (scales.some((s) => !s)) throw new BadRequestException('信度分析只接受量尺題。');
  const reverse = [...new Set(input.reverse ?? [])];
  if (reverse.some((id) => !scaleIds.includes(id)))
    throw new BadRequestException('反向計分只接受勾選的量尺題。');
  const full =
    scales.length >= 2
      ? rows
          .filter((row) => scales.every((q) => usable(row[q!.number - 1])))
          .map((row) =>
            scales.map((q) => {
              const score = value(q!, row[q!.number - 1][0]);
              return reverse.includes(q!.number)
                ? value(q!, 0) + value(q!, q!.options.length - 1) - score
                : score;
            }),
          )
      : [];
  return {
    cross: x && y ? crossTab(x, y, rows) : null,
    reliability: reliabilityDetails(scaleIds, full, reverse),
  };
}
function profile(q: Q | undefined, baseline: Q | undefined, benchmark: StudyInput['benchmark']) {
  if (
    !q ||
    q.kind !== 'single' ||
    !baseline ||
    q.options.length !== baseline.options.length ||
    (benchmark && benchmark.shares.length !== q.options.length)
  ) {
    if (benchmark) throw new BadRequestException('目標比例須對應同一單選題的每個選項');
    return null;
  }
  const n = q.answered - q.unclassified,
    other = baseline.answered - baseline.unclassified;
  const rows = q.options.map((o, i) => {
    const target = benchmark ? benchmark.shares[i] : other ? (100 * baseline.options[i].count) / other : null;
    const actual = n ? (100 * o.count) / n : null;
    return {
      label: o.label,
      actual: actual === null ? null : round(actual),
      target: target === null ? null : round(target),
      gap: actual === null || target === null ? null : round(actual - target),
    };
  });
  const largest = rows.filter((o) => o.gap !== null).sort((a, b) => Math.abs(b.gap!) - Math.abs(a.gap!))[0];
  return {
    question: q.number,
    rows,
    n,
    baseline: benchmark ? '自訂目標' : '全部來源',
    largest: largest?.gap == null ? null : Math.abs(largest.gap),
  };
}
export async function readStudy(db: AppDb, owner: string, id: string, input: StudyInput) {
  return db.transaction(async (tx) => {
    const [c] = (
      await tx.execute<{
        statistics: Summary;
        title: string;
      }>(sql`SELECT statistics,title FROM external_campaigns
     WHERE id=${id} AND owner_id=${owner} AND research AND statistics IS NOT NULL FOR SHARE`)
    ).rows;
    if (!c) throw new NotFoundException('此活動沒有進階研究資料');
    const groups = await loadSamples(tx, id),
      rows = groups[input.scope];
    const stats = report(summarize(c.statistics, rows));
    const counts = { valid: groups.valid.length, matched: groups.matched.length, all: groups.all.length };
    const compare = stats.questions.find((t) =>
      input.benchmark ? t.number === input.benchmark.question : t.kind === 'single',
    );
    const source =
      input.scope === 'all' || input.benchmark ? stats : report(summarize(c.statistics, groups.all));
    const balance = profile(
      compare,
      compare ? source.questions[compare.number - 1] : undefined,
      input.benchmark,
    );
    const facts = {
      analysis: evidence(stats, rows, input),
      scope: input.scope,
      counts,
      ...stats,
      ...research(stats, rows, input),
      balance,
      weighting: postStratify(stats, rows, input.benchmark),
    };
    const revision = createHash('sha256').update(JSON.stringify(facts)).digest('hex');
    return { rows, title: maskIdentifiers(c.title), data: { ...facts, revision } };
  });
}
export type Study = Awaited<ReturnType<typeof readStudy>>;
