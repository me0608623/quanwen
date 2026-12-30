import { parse } from 'csv-parse/browser/esm/sync';
export function readSheet(text: string): string[][] {
  if (!text || text.length > 512000 || /[\u0000\uFFFD]/u.test(text)) throw Error('encoding');
  let cells = 0;
  const rows = parse(text, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    max_record_size: 16384,
    on_record: (row: string[]) => {
      if (row.length > 60 || (cells += row.length) > 60000) throw Error('size');
      return row;
    },
  }) as string[][];
  if (rows.length < 2 || rows.length > 5001 || rows[0]!.some((s) => !s.trim() || s.length > 200))
    throw Error('columns');
  return rows;
}
export function summarizeSheet(table: string[][], key: number, column: number) {
  if (
    !Number.isInteger(column) ||
    !Number.isInteger(key) ||
    key === column ||
    key < -1 ||
    column < 0 ||
    column >= table[0]!.length ||
    key >= table[0]!.length
  )
    throw Error('column');
  const seen = new Set<string>(),
    counts = new Map<string, number>();
  let duplicate = 0,
    missingKey = 0,
    empty = 0,
    valid = 0,
    points = 0,
    n = 0;
  for (const row of table.slice(1)) {
    if (key >= 0) {
      const id = row[key]!.trim();
      if (!id) {
        missingKey++;
        continue;
      }
      if (seen.has(id)) {
        duplicate++;
        continue;
      }
      seen.add(id);
    }
    const value = row[column]!.trim();
    if (!value) {
      empty++;
      continue;
    }
    valid++;
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (/^[1-5]$/.test(value)) {
      points += Number(value);
      n++;
    }
  }
  return {
    duplicate,
    missingKey,
    empty,
    valid,
    distinct: counts.size,
    top: valid >= 5 ? Math.max(...counts.values()) : null,
    mean: n >= 5 && n === valid ? Math.round((points * 100) / n) / 100 : null,
  };
}
