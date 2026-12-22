import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import type { Campaign } from './campaigns';
import { reconcile } from './accounting';

export const limits = { award: 500, budget: 10000, medium: 100, wait: 15, history: 3 };
export async function checkLedger(tx: DbExecutor, c: Campaign) {
  if (!(await reconcile(tx, c)).ok) throw new ConflictException('獎勵帳務不符，請先對帳。');
}
// Include the full committed budget, even for a draw that has not picked winners yet.
export async function largeBudget(tx: DbExecutor, c: Campaign) {
  if (c.amount >= limits.award || c.amount * c.slots >= limits.budget) return true;
  const [r] = (
    await tx.execute<{ held: boolean }>(sql`SELECT coalesce(sum(amount*slots),0)>=${limits.budget} AS held
 FROM external_campaigns WHERE owner_id=${c.owner_id} AND (settled_at IS NULL OR created_at>=now()-interval '24 hours')`)
  ).rows;
  return r.held;
}
export async function requireHistory(tx: DbExecutor, c: Campaign, member: string) {
  if (c.amount < limits.medium) return false;
  const [r] = (
    await tx.execute<{
      eligible: boolean;
    }>(sql`SELECT count(distinct c.owner_id) FILTER(WHERE t.verified_at IS NOT NULL)>=${limits.history}
 AND count(*) FILTER(WHERE t.review_state='rejected' AND t.appeal IS NOT NULL)=0 AS eligible
 FROM external_tickets t JOIN external_campaigns c ON c.id=t.campaign
 WHERE t.member=${member} AND (t.verified_at>=now()-interval '90 days' OR t.review_at>=now()-interval '90 days')`)
  ).rows;
  return !r.eligible;
}
export async function drawBlocked(tx: DbExecutor, c: Campaign) {
  if (!c.google || c.mode !== 'draw') return false;
  const result = await tx.execute(sql`SELECT 1 FROM external_tickets t JOIN external_observations o
 ON o.campaign=t.campaign AND o.receipt=t.receipt WHERE t.campaign=${c.id} AND (o.altered OR o.missing) LIMIT 1`);
  return !!result.rows.length;
}
