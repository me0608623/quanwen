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
  return { id: 'sheet', columns, items, cursor: null, mapping };
}
export async function loadSheet(id: string, access: string, research: boolean, headersOnly = false) {
  return parseSheet(await sheetRows(id, access, headersOnly), research);
}
