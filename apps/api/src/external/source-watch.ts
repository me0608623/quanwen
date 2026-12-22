import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { createHmac } from 'node:crypto';
import type { DbExecutor } from '../db';
import { digest, normalize, receiptHash, type Campaign, type Evidence } from './campaigns';
import { isContactField, maskIdentifiers } from '../common/pii';
import type { Column } from './form-statistics';

export function layout(columns: Column[]) {
  return columns.map((q, i) => ({
    number: i + 1,
    kind: q.kind,
    signature: digest(JSON.stringify(q)),
    key: digest(q.key),
    label: isContactField(q.title)
      ? '聯絡欄位（排除）'
      : maskIdentifiers(q.title)
          .replace(/QW[A-F0-9]{24}/gi, '[代碼]')
          .slice(0, 90),
  }));
}
export type Layout = ReturnType<typeof layout>;
export type SourceState = {
  altered: number;
  missing: number;
  duplicates: number;
  repeated?: number;
  drift: boolean;
  fields: string[];
  version: string;
  mapping?: { positions: number[]; ignored: number };
};
type Event = Partial<SourceState> & {
  status: string;
  rows?: number;
  accepted?: number;
  held?: number;
  full?: boolean;
  message?: string;
};
export async function logSync(tx: DbExecutor, id: string, event: Event, notify = false) {
  await tx.execute(
    sql`INSERT INTO external_sync_log(campaign,summary) VALUES(${id},${JSON.stringify(event)}::jsonb)`,
  );
  await tx.execute(
    sql`DELETE FROM external_sync_log WHERE campaign=${id} AND id IN (SELECT id FROM external_sync_log WHERE campaign=${id} ORDER BY id DESC OFFSET 40)`,
  );
  if (notify)
    await tx.execute(sql`INSERT INTO notifications(user_id,type,title,body,metadata)
  SELECT owner_id,'system','外部問卷需要檢查',${event.message ?? '來源有變更，請查看同步紀錄及待複核項目。'},jsonb_build_object('campaign',id,'href','/dashboard/external') FROM external_campaigns WHERE id=${id}`);
}
export async function requireOriginal(tx: DbExecutor, id: string, reference: string) {
  const [r] = (
    await tx.execute(
      sql`SELECT 1 FROM external_observations WHERE campaign=${id} AND receipt=${reference} AND (altered OR missing)`,
    )
  ).rows;
  if (r) throw new ConflictException('這筆回覆已變更或缺漏。請先還原來源並補同步，或不通過複核。');
}
export async function observe(
  tx: DbExecutor,
  c: Campaign,
  columns: Column[],
  items: Evidence[],
  scan: string | null,
  last: boolean,
  mapping?: SourceState['mapping'],
) {
  const now = layout(columns),
    before = c.source_layout ?? now;
  const fields = Array.from({ length: Math.max(before.length, now.length) }, (_, i) => i)
    .filter((i) => before[i]?.signature !== now[i]?.signature)
    .map((i) => 'Q' + (i + 1) + (before[i] ? (now[i] ? ' 變更' : ' 移除') : ' 新增'));
  const entries = new Map<string, string>();
  const sheetRows = new Map<string, number>();
  const tags = new Map<string, string>();
  let duplicates = 0;
  const conflicts = new Set<string>();
  const claims = new Map<string, number>();
  for (const e of items) {
    if (!e.reference) continue;
    const key = receiptHash(c.id, e.reference, true);
    const original = Date.parse(e.created ?? '');
    const code = normalize(e.code);
    // Only a per-campaign keyed digest is retained. Sort keys so API ordering is irrelevant.
    const print = createHmac('sha256', process.env.PII_ENCRYPTION_KEY || c.seed)
      .update(
        JSON.stringify([
          c.id,
          key,
          code,
          e.created,
          // Forms updates lastSubmittedTime even when the participant restores the original answers.
          Object.entries(e.answers ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        ]),
      )
      .digest('hex');
    if (entries.has(key)) {
      duplicates++;
      if (entries.get(key) !== print) conflicts.add(key);
      continue;
    }
    if (!Number.isFinite(original) || original < +new Date(c.created_at) || original > +new Date(c.deadline))
      continue;
    entries.set(key, print);
    if (e.sourceRow) sheetRows.set(key, e.sourceRow);
    if (/^QW[A-F0-9]{24}$/.test(code)) tags.set(key, digest(c.id + '|claim|' + code));
    if (code) claims.set(code, (claims.get(code) ?? 0) + 1);
  }
  const values = [...entries].map(
    ([key, print]) =>
      sql`(${c.id},${key},${print},${scan}::uuid,${conflicts.has(key)},${sheetRows.get(key) ?? null},${tags.get(key) ?? null})`,
  );
  if (values.length)
    await tx.execute(sql`INSERT INTO external_observations AS o(campaign,receipt,snapshot,scan,altered,source_row,claim_tag) VALUES ${sql.join(values, sql`,`)}
 ON CONFLICT(campaign,receipt) DO UPDATE SET scan=excluded.scan,missing=false,source_row=excluded.source_row,claim_tag=excluded.claim_tag,
  altered=excluded.altered OR o.snapshot<>excluded.snapshot OR (excluded.scan IS NOT NULL AND o.scan=excluded.scan AND o.altered)`);
  if (scan && last)
    await tx.execute(
      sql`UPDATE external_observations SET missing=true WHERE campaign=${c.id} AND scan IS DISTINCT FROM ${scan}::uuid`,
    );
  // Acknowledging a case never clears a conflict. The next verified scan alone may do so.
  await tx.execute(sql`WITH changed AS (
    SELECT receipt,CASE WHEN missing THEN 'missing' WHEN altered THEN 'altered' END AS kind
      FROM external_observations WHERE campaign=${c.id} AND (missing OR altered OR issue IS NOT NULL)
  ) UPDATE external_observations o SET issue=CASE WHEN d.kind IS NOT NULL THEN gen_random_uuid() END,
    issue_kind=d.kind,detected_at=CASE WHEN d.kind IS NOT NULL THEN now() END,seen_at=NULL
    FROM changed d WHERE o.campaign=${c.id} AND d.receipt=o.receipt AND o.issue_kind IS DISTINCT FROM d.kind`);
  const [summary] = (
    await tx.execute<{ altered: number; missing: number; repeated: number }>(
      sql`SELECT count(*) FILTER(WHERE altered AND NOT missing)::int altered,count(*) FILTER(WHERE missing)::int missing, (count(claim_tag) FILTER(WHERE NOT missing) - count(DISTINCT claim_tag) FILTER(WHERE NOT missing))::int repeated FROM external_observations WHERE campaign=${c.id}`,
    )
  ).rows;
  const state: SourceState = {
    ...summary,
    duplicates: duplicates + [...claims.values()].reduce((n, x) => n + x - 1, 0),
    fields: fields.slice(0, 50),
    drift: fields.length > 0,
    version: digest(JSON.stringify(now)).slice(0, 12),
    mapping,
  };
  const incidents = (s?: SourceState | null) => (s ? Number(s.drift) + s.altered + s.missing : 0);
  const notify =
    incidents(state) > 0 &&
    (incidents(c.source_status) !== incidents(state) || state.version !== c.source_status?.version);
  await tx.execute(sql`UPDATE external_campaigns SET source_layout=coalesce(source_layout,${JSON.stringify(now)}::jsonb),source_status=${JSON.stringify(state)}::jsonb, sync_failures=0,
  last_scan=CASE WHEN ${!!scan && last} THEN now() ELSE last_scan END WHERE id=${c.id}`);
  return { state, notify };
}
