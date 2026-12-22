import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type AppDb, type DbExecutor } from '../db';
import { maskIdentifiers } from '../common/pii';
import { checkLedger, limits, largeBudget, requireHistory } from './guards';
import { dueAt } from './risk-monitor';
import { requireOriginal } from './source-watch';
import { locked, settle, type Campaign } from './campaigns';
import { release } from './external-ledger';
import { refreshSamples } from './samples';
import { reconcile } from './accounting';

type Actor = { id: string; role: string };
const note = z
  .string()
  .trim()
  .min(3)
  .max(240)
  .transform((s) => maskIdentifiers(s.replace(/QW[A-F0-9]{24}/gi, '[代碼]')));
export const verdict = z.object({ approve: z.boolean(), note }).strict();
export const message = z.object({ note }).strict();
export const ticketInput = z.object({ browser: z.string().uuid().optional() }).strict();
async function restart(tx: DbExecutor, id: string) {
  await tx.execute(sql`UPDATE external_campaigns SET last_sync=NULL,next_sync=now(),cursor_token=NULL,lease=NULL,lease_until=NULL
  WHERE id=${id} AND google AND settled_at IS NULL`);
}
@Injectable()
export class Review {
  constructor(@Inject(DB) private readonly db: AppDb) {}
  async queue(actor: Actor, id?: string) {
    if (!id && actor.role !== 'admin') throw new ForbiddenException('僅限平台複核');
    return (
      await this.db
        .execute(sql`SELECT c.title,t.id,t.campaign,c.amount,c.mode, t.platform_review,t.approve_after,RIGHT(t.code,6) AS suffix,t.review_reason,t.review_at,t.review_state,t.decision,
     ${dueAt} AS due_at,${dueAt}<=now() AS overdue,
     ${id ? sql`NULL` : sql`t.appeal`} AS appeal FROM external_tickets t JOIN external_campaigns c ON t.campaign=c.id
    WHERE c.settled_at IS NULL AND ${
      id
        ? sql`c.id=${id} AND c.owner_id=${actor.id} AND t.review_state='pending' AND NOT t.platform_review`
        : sql`t.review_state IN ('appealed','pending') AND t.member<>${actor.id} AND c.owner_id<>${actor.id}`
    }
    ORDER BY overdue DESC, (t.review_state='appealed') DESC,due_at,t.id LIMIT 100`)
    ).rows;
  }
  async appeal(member: string, id: string, text: string) {
    return this.db.transaction(async (tx) => {
      await locked(tx, id);
      const res =
        await tx.execute(sql`UPDATE external_tickets SET review_state='appealed',appeal=${text},review_at=now()
     WHERE campaign=${id} AND member=${member} AND review_state='declined'
     AND review_at>now()-interval '48 hours' RETURNING id`);
      if (!res.rows.length) throw new ConflictException('申訴期限已過或已送出');
      return { submitted: true };
    });
  }
  async decide(actor: Actor, id: string, ticket: string, request: z.infer<typeof verdict>) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id);
      const owner = actor.id === c.owner_id;
      if (!owner && actor.role !== 'admin') throw new ForbiddenException();
      if (c.settled_at || c.audit_result?.ok === false) throw new ConflictException('已結算或帳務異常');
      const [t] = (
        await tx.execute<{
          member: string;
          id: string;
          review_state: string;
          review_ref: string;
          platform_review: boolean;
          delayed: boolean;
          recent: boolean;
        }>(sql`SELECT id,member,review_state,review_ref,platform_review,approve_after>now() AS delayed,review_at>now()-${limits.wait}::int*interval '1 minute' AS recent FROM external_tickets
     WHERE campaign=${id} AND id=${ticket} AND verified_at IS NULL AND review_ref IS NOT NULL AND
     review_state IN ('pending','appealed') FOR UPDATE`)
      ).rows;
      if (!t || t.member === actor.id || (owner && t.review_state === 'appealed'))
        throw new NotFoundException('找不到待複核紀錄');
      // Include tickets that were already pending when a campaign crossed the limit.
      const escalated =
        request.approve &&
        !t.platform_review &&
        ((await largeBudget(tx, c)) || (await requireHistory(tx, c, t.member)));
      if ((t.platform_review || escalated) && owner) throw new ForbiddenException('本案須由平台獨立複核');
      if (request.approve && (t.delayed || (escalated && t.recent)))
        throw new ConflictException('尚在等待期，請稍後再核准。');
      if (request.approve) await checkLedger(tx, c);
      if (request.approve && c.google && (c.cursor_token || c.lease))
        throw new ConflictException('來源仍在分頁同步，請完成核對後再通過。');
      if (request.approve && c.google) await requireOriginal(tx, id, t.review_ref);
      const status = request.approve ? 'approved' : t.review_state === 'appealed' ? 'rejected' : 'declined';
      await tx.execute(sql`UPDATE external_tickets SET reviewer=${actor.id},review_state=${status},decision=${request.note},
     review_at=now() ${request.approve ? sql`,verified_at=now(),receipt=review_ref` : sql.empty()} WHERE id=${ticket}`);
      if (request.approve) {
        if (c.mode === 'fixed') await release(tx, c, [t], false);
        if (c.research && c.statistics) await refreshSamples(tx, id, c.statistics);
        const count = (
          await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int n FROM external_tickets WHERE campaign=${id} AND verified_at IS NOT NULL`,
          )
        ).rows[0].n;
        if (c.google && c.statistics && !c.research) await restart(tx, id);
        else if (count === c.capacity && !c.cursor_token) await settle(tx, c);
      } else if (status === 'rejected') await restart(tx, id);
      await tx.execute(sql`UPDATE external_campaigns SET audit_result=NULL,audited_at=NULL WHERE id=${id}`);
      return { status };
    });
  }
  async audit(owner: string, id: string) {
    return this.db.transaction(async (tx) => reconcile(tx, await locked(tx, id, owner)));
  }
}

export async function maintain(db: AppDb) {
  await db.execute(
    sql`UPDATE external_tickets SET browser_hash=NULL WHERE browser_hash IS NOT NULL AND issued_at<now()-interval '24 hours'`,
  );
  const ids = (
    await db.execute<{
      id: string;
    }>(sql`SELECT c.id FROM external_campaigns c WHERE audited_at IS NULL OR audited_at<=now()-interval '1 day'
   OR EXISTS(SELECT 1 FROM external_tickets t WHERE campaign=c.id AND review_state='declined' AND review_at<=now()-interval '48 hours')
   ORDER BY audited_at NULLS FIRST LIMIT 20`)
  ).rows;
  for (const { id } of ids)
    await db.transaction(async (tx) => {
      const c = await locked(tx, id);
      const rejected =
        await tx.execute(sql`UPDATE external_tickets SET review_state='rejected' WHERE campaign=${id}
     AND review_state='declined' AND review_at<=now()-interval '48 hours' RETURNING id`);
      if (rejected.rows.length) await restart(tx, id);
      await reconcile(tx, c);
    });
}
