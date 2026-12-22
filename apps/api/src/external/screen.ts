import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import type { Campaign, Evidence } from './campaigns';
import { readValues, type Column } from './form-statistics';
export type Issued = { id: string; member: string; issued_at: Date; browser_hash: string | null };

export function responseSignals(columns: Column[], row: Evidence, issued: Date) {
  const reasons: string[] = [];
  const values = readValues(columns, row.answers);
  const elapsed = Date.parse(row.created ?? '') - +new Date(issued);
  if (values.filter((v) => v.length).length >= 6 && elapsed >= 0 && elapsed < 3000)
    reasons.push('領碼至交卷不到 3 秒且已答至少 6 題');
  let prev = '',
    run = 0;
  for (const [i, col] of columns.entries()) {
    const current =
      col.kind === 'scale' && values[i].length === 1 ? JSON.stringify([col.values, values[i][0]]) : '';
    run = current ? (prev === current ? run + 1 : 1) : 0;
    if (run >= 8) {
      reasons.push('連續 8 道同尺度量尺選擇相同');
      break;
    }
    prev = current;
  }
  return reasons;
}
export async function screen(tx: DbExecutor, c: Campaign, t: Issued, e: Evidence, columns: Column[]) {
  const reasons = c.google ? responseSignals(columns, e, t.issued_at) : [];
  if (c.source_status?.drift) reasons.push('題目版本已變更，請核對原始問卷');
  if (c.review_all && !c.sheet) reasons.push('發卷者選擇逐筆確認');
  if (c.sheet) reasons.push('試算表可由編輯者修改，請核對原始回覆');
  if (t.browser_hash) {
    const [associated] = (
      await tx.execute<{ same: boolean; others: number }>(sql`SELECT bool_or(campaign=${c.id}) AS same,
      count(DISTINCT member)::int AS others FROM external_tickets WHERE browser_hash=${t.browser_hash}
      AND member<>${t.member} AND issued_at>=now()-interval '24 hours'`)
    ).rows;
    if (associated?.same || associated?.others >= 2) reasons.push('同一瀏覽器有其他帳號領碼');
  }
  const [recent] = (
    await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM external_tickets
    WHERE member=${t.member} AND verified_at>=now()-interval '1 hour'`)
  ).rows;
  if (recent.n >= 10) reasons.push('一小時內已核對至少 10 個外部活動');
  if (!c.google && e.flag) reasons.push('發卷者提出答卷一致性疑慮');
  return reasons.join('、');
}
