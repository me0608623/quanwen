import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { sheetRows } from './google-client';
import { parseTable } from './statistics-store';
import type { Evidence } from './campaigns';
const payload = z.object({
  values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(54)).max(502),
});
const required = ['外部回覆編號', '券問識別碼', '交卷時間'];
export function parseSheet(body: unknown, research: boolean) {
  const data = payload.safeParse(body);
  if (!data.success || !data.data.values.length)
    throw new BadRequestException('請在「券問」工作表加入標題列。');
  const [header, ...rows] = data.data.values;
  if (
    rows.length > 500 ||
    header.length > 53 ||
    header.length < 4 ||
    required.some((k, i) => header[i] !== k)
  )
    throw new BadRequestException('試算表限 500 列、50 題。前三欄須為外部回覆編號、券問識別碼、交卷時間。');
  const lines = [header, ...rows.filter((row) => row.some((v) => String(v ?? '').trim()))].map((row) => {
    if (row.length > header.length) throw new BadRequestException('試算表有未命名的欄位。');
    return Array.from({ length: header.length }, (_, i) => {
      const s = String(row[i] ?? '').trim();
      if (s.length > 2000 || /[\t\r\n]/.test(s))
        throw new BadRequestException('請移除過長、換行或定位字元。');
      return s;
    });
  });
  const [head, ...all] = lines;
  const title = [head[0], ...head.slice(3)];
  const table = [
    title,
    ...(all.length ? all.map((r) => [r[0], ...r.slice(3)]) : [['check', ...head.slice(3).map(() => '')]]),
  ]
    .map((row) => row.join('\t'))
    .join('\n');
  if (table.length > 75000) throw new BadRequestException('試算表資料量超過 75,000 字元。');
  const { columns, rows: parsed } = parseTable(table, research);
  const items: Evidence[] = all.map((r, i) => {
    const stamp = z.string().datetime({ offset: true }).safeParse(r[2]);
    if (!stamp.success) throw new BadRequestException(`第 ${i + 2} 列交卷時間請用含時區的 ISO 時間純文字。`);
    const values = parsed[i].values();
    return {
      created: stamp.data,
      submitted: stamp.data,
      reference: parsed[i].reference.normalize('NFKC').toLowerCase(),
      code: r[1],
      answers: Object.fromEntries(
        columns.map((col, j) => [
          col.key,
          {
            textAnswers: {
              answers: (col.theme ? [r[j + 3]] : values[j]).filter(Boolean).map((value) => ({ value })),
            },
          },
        ]),
      ),
    };
  });
  return { id: 'sheet', columns, items, cursor: null };
}
export async function loadSheet(id: string, access: string, research: boolean, headersOnly = false) {
  return parseSheet(await sheetRows(id, access, headersOnly), research);
}
