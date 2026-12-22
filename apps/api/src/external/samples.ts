import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { type Column, type Summary, report } from './form-statistics';
export type Cells = number[][];
export type Sample = { cells: Cells; person: string | null; eligible: boolean; held: boolean };
export type Samples = { all: Cells[]; matched: Cells[]; valid: Cells[] };
export type Scope = keyof Samples;

export function encode(columns: Column[], answers: string[][]): Cells {
  return columns.map((col, i) => {
    const values = answers[i] ?? [];
    if (!values.length) return [];
    if (col.kind === 'presence') return [0];
    const codes = [
      ...new Set(
        values.map((v) => {
          const k = col.values.indexOf(v);
          return k < 0 && col.other ? col.values.length : k;
        }),
      ),
    ];
    return codes.includes(-1) || (col.kind !== 'multi' && codes.length !== 1) ? [-1] : codes;
  });
}
export function summarize(shape: Summary, rows: Cells[]): Summary {
  const v: Summary = {
    ...shape,
    total: rows.length,
    questions: shape.questions.map((q) => ({
      ...q,
      answered: 0,
      unclassified: 0,
      options: q.options.map((o) => ({ ...o, count: 0 })),
    })),
  };
  for (const row of rows)
    for (const [i, group] of row.entries()) {
      if (!group.length) continue;
      const q = v.questions[i];
      q.answered++;
      if (q.kind === 'presence') continue;
      if (group.includes(-1)) {
        q.unclassified++;
        continue;
      }
      for (const j of group) q.options[j].count++;
    }
  return v;
}
export function cohorts(rows: Sample[]): Samples {
  const map = new Map<string, Sample>();
  for (const r of rows) {
    if (!r.person) continue;
    const prev = map.get(r.person);
    if (!prev || r.eligible || (!prev.eligible && r.held)) map.set(r.person, r);
  }
  return {
    all: rows.map((r) => r.cells),
    matched: [...map.values()].map((r) => r.cells),
    valid: rows.filter((r) => r.eligible).map((r) => r.cells),
  };
}
export async function loadSamples(tx: DbExecutor, id: string) {
  const data = await tx.execute<Sample>(sql`SELECT s.cells,t.id AS person,
    (t.verified_at IS NOT NULL AND t.receipt=s.receipt) AS eligible,
    (t.review_ref=s.receipt) AS held
    FROM external_samples s LEFT JOIN external_tickets t ON t.campaign=s.campaign
    AND ((s.ticket IS NOT NULL AND s.ticket=t.id) OR (s.ticket IS NULL AND s.manual AND (t.receipt=s.receipt OR t.review_ref=s.receipt)))
    WHERE s.campaign=${id} ORDER BY s.ordinal`);
  return cohorts(data.rows);
}
export async function refreshSamples(tx: DbExecutor, id: string, shape: Summary) {
  // The reward summary contains only verified tickets, not the entire research cohort.
  const valid = (
    await tx.execute<{ cells: Cells }>(sql`SELECT s.cells FROM external_tickets t
    JOIN external_samples s ON s.campaign=t.campaign AND s.receipt=t.receipt
      AND (s.ticket=t.id OR (s.manual AND s.ticket IS NULL))
    WHERE t.campaign=${id} AND t.verified_at IS NOT NULL ORDER BY s.ordinal`)
  ).rows.map((r) => r.cells);
  const stats = summarize(shape, valid);
  await tx.execute(
    sql`UPDATE external_campaigns SET statistics=${JSON.stringify(stats)}::jsonb WHERE id=${id}`,
  );
  await tx.execute(sql`UPDATE external_tickets t SET counted_at=now() WHERE t.campaign=${id} AND verified_at IS NOT NULL AND counted_at IS NULL
   AND EXISTS(SELECT 1 FROM external_samples s WHERE s.campaign=t.campaign AND s.receipt=t.receipt
   AND (s.ticket=t.id OR (s.manual AND s.ticket IS NULL)))`);
  return stats.total;
}
export type StudyReport = ReturnType<typeof report>;
