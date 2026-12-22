import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { sheetRows, sheetBatch, RestartScan } from './google-client';
import { parseTable } from './statistics-store';
import type { Evidence } from './campaigns';
const payload = z.object({
  values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(54)).max(502),
});
const required = ['外部回覆編號', '券問識別碼', '交卷時間'];
export function parseSheet(body: unknown, research: boolean, offset = 0) {
  const data = payload.safeParse(body);
  if (!data.success || !data.data.values.length)
    throw new BadRequestException('請在「券問」工作表加入標題列。');
  const [raw, ...source] = data.data.values;
  const matchers = [
    /^(外部回覆編號|填答編號|回覆編號|回應識別碼|response id|respondent id|id)$/i,
    /^(券問識別碼|券問代碼|quanwen id)$/i,
    /^(交卷時間|提交時間|完成時間|時間戳記|completion time|timestamp)$/i,
  ];
  const labels = raw.map((v) =>
    String(v ?? '')
      .normalize('NFKC')
      .trim(),
  );
  const indexes = matchers.map((re) => labels.flatMap((v, i) => (re.test(v) ? [i] : [])));
  if (indexes.some((a) => a.length !== 1))
    throw new BadRequestException('請各提供唯一的外部回覆編號、券問識別碼及交卷時間欄。');
  const mapped = indexes.flat();
  const other = labels.flatMap((name, i) =>
    mapped.includes(i) ||
    /^(?:開始時間|電子郵件地址|電子郵件|姓名|電話|手機|ip|email|e-mail|name|start time|email address)$/i.test(
      name,
    )
      ? []
      : [i],
  );
  if (raw.length > 53 || source.some((row) => row.length > raw.length))
    throw new BadRequestException('原始表限 53 欄，請移除多餘的欄位。');
  const header = [...required, ...other.map((i) => raw[i])];
  const rows = source.map((row) => [...mapped, ...other].map((i) => row[i] ?? ''));
  const mapping = { positions: mapped.map((i) => i + 1), ignored: raw.length - header.length };
  if (rows.length > 500 || header.length > 53 || header.length < 4)
    throw new BadRequestException('試算表限 500 列、50 題。請保留三個必要欄位和至少一題。');
  const numbered = rows.flatMap((row, i) =>
    row.some((v) => String(v ?? '').trim()) ? [{ row, index: offset + i + 2 }] : [],
  );
  const lines = [header, ...numbered.map((r) => r.row)].map((row) => {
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
  if (table.length > 1000000) throw new BadRequestException('試算表單批資料過大，請縮短回覆內容。');
  const { columns, rows: parsed } = parseTable(table, research);
  const items: Evidence[] = all.map((r, i) => {
    const stamp = z.string().datetime({ offset: true }).safeParse(r[2]);
    if (!stamp.success)
      throw new BadRequestException(`第 ${numbered[i].index} 列交卷時間請用含時區的 ISO 時間純文字。`);
    const values = parsed[i].values();
    return {
      sourceRow: numbered[i].index,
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
  return { id: 'sheet', columns, items, cursor: null, mapping };
}
const pageSize = 250,
  maxRows = 10000;
const cursorShape = z.object({
  offset: z
    .number()
    .int()
    .positive()
    .max(maxRows - 1),
  limit: z.number().int().positive().max(maxRows),
  col: z.number().int().min(1).max(53),
  signature: z.string().length(64),
});
const indexPage = z.object({
  values: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(1)).default([]),
});
const batch = z.object({ valueRanges: z.tuple([payload, indexPage, payload.partial()]) });
const changed = () => new RestartScan('分頁期間欄位或編號順序改變，下次將從第一頁重新比對。');
function parseCursor(token: string) {
  try {
    return cursorShape.parse(JSON.parse(token));
  } catch {
    throw changed();
  }
}
function letter(n: number) {
  return (
    (n > 26 ? String.fromCharCode(64 + Math.floor((n - 1) / 26)) : '') +
    String.fromCharCode(65 + ((n - 1) % 26))
  );
}
export async function loadSheet(
  id: string,
  access: string,
  research: boolean,
  headersOnly = false,
  token: string | null = null,
) {
  const prior = token ? parseCursor(token) : null;
  const header = prior ? null : parseSheet(await sheetRows(id, access), research);
  if (headersOnly) return header!;
  const col = prior?.col ?? header!.mapping.positions[0];
  const offset = prior?.offset ?? 0;
  const column = letter(col);
  // Read the reference column separately to catch gaps, shifted rows, duplicate
  // IDs and overflow before awarding anything. Never store that column in the cursor.
  const ranges = ['A1:BB1', column + '2:' + column, 'A' + (2 + offset) + ':BB' + (1 + offset + pageSize)];
  const result = batch.safeParse(await sheetBatch(id, access, ranges));
  if (!result.success) throw new BadRequestException('無法辨識「券問」工作表分頁，請檢查標題與欄位。');
  const [first, index, block] = result.data.valueRanges;
  if (parseSheet(first, research).mapping.positions[0] !== col) throw changed();
  if (index.values.length > maxRows)
    throw new BadRequestException('工作表超過 10,000 列，已停止同步，請縮小範圍後重新比對。');
  const limit = prior?.limit ?? index.values.length;
  const normalizeId = (v: unknown) =>
    String(v ?? '')
      .normalize('NFKC')
      .trim()
      .toLowerCase();
  const refs = index.values.map((r) => normalizeId(r[0]));
  const seen = new Set<string>();
  for (const [i, ref] of refs.entries()) {
    if (!ref) continue;
    if (ref.length > 160 || seen.has(ref))
      throw new BadRequestException('第 ' + (i + 2) + ' 列編號過長或重複，請修正後補同步。');
    seen.add(ref);
  }
  const signature = createHash('sha256')
    .update(JSON.stringify([first.values[0], refs.slice(0, limit)]))
    .digest('hex');
  if (prior && signature !== prior.signature) throw changed();
  const data = block.values ?? [];
  if (data.length > pageSize) throw changed();
  for (let i = 0; i < pageSize; i++) {
    if (normalizeId(data[i]?.[col - 1]) !== (refs[offset + i] ?? '')) throw changed();
    if (!refs[offset + i] && data[i]?.some((v) => String(v ?? '').trim()))
      throw new BadRequestException('第 ' + (offset + i + 2) + ' 列缺少外部回覆編號。');
  }
  const page = parseSheet({ values: [first.values[0], ...data.slice(0, limit - offset)] }, research, offset);
  return {
    ...page,
    cursor:
      offset + pageSize < limit ? JSON.stringify({ offset: offset + pageSize, limit, col, signature }) : null,
  };
}
