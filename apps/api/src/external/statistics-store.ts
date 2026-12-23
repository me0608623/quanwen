import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type AppDb, type DbExecutor } from '../db';
import { ReportHistory } from './report-history';
import { readStudy, type StudyInput } from './study';
import { isContactField } from '../common/pii';
import { encode, refreshSamples } from './samples';
import { type Campaign, type Evidence, locked, normalize, receiptHash } from './campaigns';
import {
  type Column,
  topics,
  classify,
  type Summary,
  emptySummary,
  prepare,
  readValues,
  report,
  tally,
} from './form-statistics';

type Observation = {
  reference: string;
  code?: string;
  created?: string;
  submitted?: string;
  values: () => string[][];
};
async function record(tx: DbExecutor, c: Campaign, stats: Summary, columns: Column[], rows: Observation[]) {
  if (!prepare(stats, columns)) {
    await tx.execute(
      sql`UPDATE external_campaigns SET statistics=${JSON.stringify(stats)}::jsonb WHERE id=${c.id}`,
    );
    return 0;
  }
  const tickets = (
    await tx.execute<{ id: string; code: string; issued_at: Date }>(
      sql`SELECT id,code,issued_at FROM external_tickets WHERE campaign=${c.id}`,
    )
  ).rows;
  const byCode = new Map(tickets.map((t) => [t.code, t]));
  // Compare existing manual rows before insertion. The campaign lock covers this whole batch.
  const manual: {receipt:string;ticket:string|null;cells:number[][]}[]=[];
  const entries = rows.flatMap((row) => {
    const t = byCode.get(normalize(row.code ?? ''));
    if (c.google) {
      const submitted = Date.parse(row.submitted ?? ''),
        created = Date.parse(row.created ?? '');
      if (!(created >= +new Date(c.created_at) && created <= submitted && submitted <= +new Date(c.deadline)))
        return [];
    }
    const ticket = t && (!c.google || Date.parse(row.created ?? '') >= +new Date(t.issued_at)) ? t.id : null;
    const cells=encode(columns,row.values());
    const receipt=receiptHash(c.id,row.reference,c.google);
    if(!c.google)manual.push({receipt,ticket,cells});
    return [
      sql`(${c.id},${receipt},${ticket},${!c.google},${JSON.stringify(cells)}::jsonb)`,
    ];
  });
  if(manual.length){
    const changed=await tx.execute(sql`SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(manual)}::jsonb)
      AS incoming(receipt text,ticket uuid,cells jsonb)
      JOIN external_samples s ON s.campaign=${c.id} AND s.receipt=incoming.receipt
      WHERE s.ticket IS DISTINCT FROM incoming.ticket OR s.cells<>incoming.cells LIMIT 1`);
    if(changed.rows.length)throw new ConflictException('同一回覆編號的答案或識別碼已變動，這批資料未寫入，請核對來源。');
  }
  if (entries.length)
    await tx.execute(sql`INSERT INTO external_samples(campaign,receipt,ticket,manual,cells) VALUES ${sql.join(entries, sql`,`)}
    ON CONFLICT(campaign,receipt) DO NOTHING`);
  return (await refreshSamples(tx, c.id, stats)) - stats.total;
}
async function collect(
  tx: DbExecutor,
  id: string,
  stats: Summary,
  columns: Column[],
  rows: Observation[],
  google: boolean,
) {
  const before = stats.total;
  if (prepare(stats, columns)) {
    // The campaign lock also covers settlement on the last page. An old/edited response,
    // a repeated page or a concurrent manual import cannot contribute another observation.
    const candidates = new Map<string, Observation>();
    for (const row of rows) {
      const key = receiptHash(id, row.reference, google);
      if (!candidates.has(key)) candidates.set(key, row);
    }
    if (candidates.size) {
      const matched = await tx.execute<{
        receipt: string;
        code: string;
      }>(sql`SELECT receipt,code FROM external_tickets
        WHERE campaign=${id} AND counted_at IS NULL AND verified_at IS NOT NULL
        AND receipt IN (${sql.join(
          [...candidates.keys()].map((h) => sql`${h}`),
          sql`,`,
        )})`);
      const eligible: string[] = [];
      for (const { receipt, code } of matched.rows) {
        const row = candidates.get(receipt)!;
        if (google && normalize(row.code ?? '') !== code) continue;
        tally(stats, columns, row.values());
        eligible.push(receipt);
      }
      if (eligible.length)
        await tx.execute(sql`UPDATE external_tickets SET counted_at=now()
        WHERE campaign=${id} AND receipt IN (${sql.join(
          eligible.map((h) => sql`${h}`),
          sql`,`,
        )})`);
    }
  }
  await tx.execute(
    sql`UPDATE external_campaigns SET statistics=${JSON.stringify(stats)}::jsonb WHERE id=${id}`,
  );
  return stats.total - before;
}
export function collectGoogle(
  tx: DbExecutor,
  id: string,
  stats: Summary,
  columns: Column[],
  rows: Evidence[],
  c: Campaign,
) {
  if (c.research)
    return record(
      tx,
      c,
      stats,
      columns,
      rows.map((r) => ({ ...r, values: () => readValues(columns, r.answers) })),
    );
  return collect(
    tx,
    id,
    stats,
    columns,
    rows.map((r) => ({
      reference: r.reference,
      code: r.code,
      values: () => readValues(columns, r.answers),
    })),
    true,
  );
}

export const importInput = z
  .object({ batch: z.boolean().optional(), table: z.string().max(75000).min(3) })
  .strict();
export function parseTable(table: string, research = false) {
  // Restricted tab-separated data, never arbitrary CSV columns or respondent free text.
  const [header, ...lines] = table
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim());
  const [ref, ...head] = (header ?? '').split('\t').map((h) => h.trim());
  const hasCode = research && head[0] === '券問識別碼';
  if (hasCode) head.shift();
  if (ref !== '外部回覆編號' || !lines.length || lines.length > 500 || !head.length || head.length > 50)
    throw new BadRequestException('請貼上含「外部回覆編號」欄的試算表，最多 50 題、500 列。');
  const columns: Column[] = head.map((h, i) => {
    const theme = research && h.endsWith('{主題}');
    const single = h.match(/^([^()]+)\(([^()]*\|[^()]*)\)$/);
    if (theme) h = h.slice(0, -4).trim();
    const parts = single ?? h.match(/^([^\[\]]+)(?:\[([^\[\]]+)\])?$/);
    const title = parts?.[1]?.trim();
    const opts = parts?.[2]?.split('|').map((o) => o.trim());
    if (
      !title ||
      title.length > 100 ||
      isContactField(title) ||
      title.includes('識別碼') ||
      (opts &&
        (opts.length < 2 ||
          opts.length > 50 ||
          opts.some((o) => !o || o.length > 80) ||
          new Set(opts).size !== opts.length))
    )
      throw new BadRequestException(`第 ${i + 1} 題請使用非個資題名及不重複的選項。`);
    if (theme) {
      if (opts) throw new BadRequestException('主題欄不能附加選項');
      return { key: String(i), title: title + '（主題）', kind: 'multi', theme: true, values: topics };
    }
    return {
      key: String(i),
      title,
      kind: single ? 'single' : opts ? 'multi' : 'scale',
      values: opts ?? Array.from({ length: 11 }, (_, n) => String(n)),
    };
  });
  const seen = new Set<string>();
  const rows = lines.map((line, n) => {
    const [reference, ...cells] = line.split('\t').map((v) => v.trim());
    const code = hasCode ? cells.shift() : undefined;
    if (code && !/^QW[A-F0-9]{24}$/.test(normalize(code))) throw new BadRequestException('識別碼格式錯誤');
    const key = reference.normalize('NFKC').toLowerCase();
    if (!reference || reference.length > 160 || seen.has(key) || cells.length !== columns.length)
      throw new BadRequestException(`第 ${n + 2} 列編號空白、重複或欄數不符。`);
    seen.add(key);
    const values = cells.map((v, i) => {
      if (columns[i].theme) return classify(v);
      const picks = v ? v.split('|').map((s) => s.trim()) : [];
      if (
        (columns[i].kind !== 'multi' && picks.length > 1) ||
        picks.some((s) => !columns[i].values.includes(s))
      )
        throw new BadRequestException(`第 ${n + 2} 列第 ${i + 1} 題請使用 0 至 10 的整數或標題列出的選項。`);
      return picks;
    });
    return { reference, code, values: () => values };
  });
  return { columns, rows };
}
@Injectable()
export class StatisticsStore {
  readonly history: ReportHistory;
  constructor(@Inject(DB) private readonly db: AppDb) {
    this.history = new ReportHistory(db);
  }
  async enable(owner: string, id: string) {
    await this.db.transaction(async (tx) => {
      const c = await locked(tx, id, owner);
      if (!c.google || !c.token_box || c.settled_at)
        throw new ConflictException('請先連接尚未結算的 Google 表單。');
      if (c.statistics) return;
      await tx.execute(sql`UPDATE external_campaigns SET statistics=${JSON.stringify(emptySummary())}::jsonb,
        lease=NULL,lease_until=NULL,last_sync=NULL,cursor_token=NULL,next_sync=now() WHERE id=${id}`);
    });
    return { enabled: true };
  }
  async import(owner: string, id: string, table: string, batch = false) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id, owner);
      if (c.google) throw new ConflictException('Google 活動僅接受授權同步。');
      const { columns, rows } = parseTable(table, c.research);
      const stats = c.statistics ?? emptySummary();
      if (c.research) {
        const count = async () =>
          (
            await tx.execute<{ n: number }>(
              sql`SELECT count(*)::int n FROM external_samples WHERE campaign=${id}`,
            )
          ).rows[0].n;
        const before = await count();
        await record(tx, c, stats, columns, rows);
        if (stats.changed) throw new ConflictException('題名、順序與選項須與首次匯入相同。');
        const after = await count();
        if (after>10000) throw new ConflictException('單一活動最多 10,000 份來源回覆，這批資料未寫入。');
        const added = after - before;
        return { added, ignored: rows.length - added };
      }
      const added = await collect(tx, id, stats, columns, rows, false);
      if (stats.changed) throw new ConflictException('題名、順序與選項須與首次匯入相同。');
      if (!stats.total) {
        if (!batch) throw new BadRequestException('沒有符合已核對回覆的編號。');
        if (!c.statistics)
          await tx.execute(sql`UPDATE external_campaigns SET statistics=NULL WHERE id=${id}`);
      }
      return { added, ignored: rows.length - added };
    });
  }
  async study(owner: string, id: string, d: StudyInput) {
    return readStudy(this.db, owner, id, d);
  }
  async get(owner: string, id: string) {
    const [c] = (
      await this.db.execute<{ statistics: Summary | null }>(sql`SELECT statistics FROM external_campaigns
      WHERE id=${id} AND owner_id=${owner}`)
    ).rows;
    if (!c) throw new NotFoundException('找不到此活動');
    return report(c.statistics ?? emptySummary());
  }
}
