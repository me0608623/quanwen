import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  Injectable,
  Inject,
} from '@nestjs/common';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, type AppDb, type DbExecutor } from '../db';
import type { Summary } from './form-statistics';
import { commitment, lotteryTicket } from '../wallet/lottery-pool';
import { reserve, release, type Budget, type Payee } from './external-ledger';

export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const normalize = (s: string) => s.trim().toUpperCase().replace(/[ -]/g, '');
export const createInput = z
  .object({
    requestId: z.string().uuid(),
    title: z.string().trim().min(1).max(80),
    link: z
      .string()
      .trim()
      .url()
      .max(1500)
      .refine((s) => {
        try {
          const u = new URL(s);
          return u.protocol === 'https:' && !u.username && !u.password && !u.pathname.endsWith('/edit');
        } catch {
          return false;
        }
      }),
    google: z.boolean(),
    mode: z.enum(['fixed', 'draw']),
    amount: z.number().int().min(1).max(1000),
    capacity: z.number().int().min(1).max(500),
    slots: z.number().int().min(1).max(500),
    days: z.number().int().min(1).max(90),
  })
  .strict()
  .refine((d) => d.slots <= d.capacity && (d.mode === 'draw' || d.capacity === d.slots));
export const manualInput = z
  .object({
    code: z
      .string()
      .trim()
      .max(48)
      .transform(normalize)
      .pipe(z.string().regex(/^QW[A-F0-9]{24}$/)),
    reference: z.string().trim().min(1).max(160),
  })
  .strict();
type Campaign = Budget & {
  mode: 'fixed' | 'draw';
  capacity: number;
  seed: string;
  deadline: Date;
  settled_at: Date | null;
  google: boolean;
  token_box: string | null;
  lease: string | null;
  last_sync: Date | null;
  statistics: Summary | null;
};
export type Evidence = {
  code: string;
  reference: string;
  created?: string;
  submitted?: string;
  answers?: Record<string, unknown>;
};
export const receiptHash = (id: string, reference: string, google: boolean) =>
  digest(id + '|' + (google ? reference : reference.trim().normalize('NFKC').toLowerCase()));
export async function locked(tx: DbExecutor, id: string, owner?: string) {
  const [c] = (
    await tx.execute<Campaign>(sql`SELECT * FROM external_campaigns WHERE id=${id}
    ${owner ? sql`AND owner_id=${owner}` : sql.empty()} FOR UPDATE`)
  ).rows;
  if (!c) throw new NotFoundException('找不到此活動');
  return c;
}
const rank = (id: string, seed: string, entry: string) => digest([seed, lotteryTicket(id, entry)].join('|'));
async function settle(tx: DbExecutor, c: Campaign) {
  const pool =
    c.mode === 'draw'
      ? (
          await tx.execute<Payee>(sql`SELECT id,member FROM external_tickets
      WHERE campaign=${c.id} AND verified_at IS NOT NULL`)
        ).rows
      : [];
  pool.sort((a, b) => rank(c.id, c.seed, a.id).localeCompare(rank(c.id, c.seed, b.id)));
  const refund = await release(tx, c, pool.slice(0, c.slots), true);
  await tx.execute(sql`UPDATE external_campaigns SET settled_at=now(),refunded=${refund},
    token_box=NULL,lease=NULL,lease_until=NULL,cursor_token=NULL,grant_id=NULL WHERE id=${c.id}`);
  await tx.execute(sql`DELETE FROM external_consent WHERE campaign=${c.id}`);
}

@Injectable()
export class Campaigns {
  constructor(@Inject(DB) private readonly db: AppDb) {}
  async create(owner: string, d: z.infer<typeof createInput>) {
    const id = randomUUID(),
      seed = randomBytes(32).toString('hex');
    const proof = commitment(id, d.amount, d.slots, seed);
    return this.db.transaction(async (tx) => {
      const created = await tx.execute(sql`INSERT INTO external_campaigns
        (id,owner_id,request_id,title,link,mode,amount,capacity,slots,seed,commitment,deadline,google)
        VALUES(${id},${owner},${d.requestId},${d.title},${d.link},${d.mode},${d.amount},${d.capacity},
          ${d.slots},${seed},${proof},now()+${d.days}::int*interval '1 day',${d.google})
        ON CONFLICT(owner_id,request_id) DO NOTHING RETURNING id`);
      if (!created.rows.length)
        return (
          await tx.execute<{ id: string }>(sql`SELECT id FROM external_campaigns
        WHERE owner_id=${owner} AND request_id=${d.requestId}`)
        ).rows[0];
      await reserve(tx, { ...d, id, owner_id: owner });
      return { id };
    });
  }
  async list(member: string, mine: boolean, id?: string) {
    return (
      await this.db.execute(sql`SELECT c.id,c.title,c.link,c.mode,c.amount,c.capacity,c.slots,
      c.deadline,c.deadline<=now() AS expired,c.settled_at,c.refunded,c.google,c.commitment,
      c.token_box IS NOT NULL AS connected, c.owner_id=${member} AS owner,
      CASE WHEN c.owner_id=${member} THEN c.last_sync END AS last_sync,
      c.statistics IS NOT NULL AS collecting,
      CASE WHEN c.owner_id=${member} THEN c.sync_error END AS sync_error,
      CASE WHEN c.owner_id=${member} THEN c.form_id END AS form_id,
      CASE WHEN c.owner_id=${member} THEN stats.issued END AS issued,
      stats.verified,stats.paid,t.code,t.verified_at,t.paid_at,t.id AS ticket_id
      FROM external_campaigns c
      LEFT JOIN external_tickets t ON t.campaign=c.id AND t.member=${member}
      CROSS JOIN LATERAL (SELECT count(*)::int issued,count(verified_at)::int verified,count(paid_at)::int paid
        FROM external_tickets WHERE campaign=c.id) stats
      WHERE ${
        mine
          ? sql`c.owner_id=${member}`
          : sql`(t.id IS NOT NULL OR
        (c.owner_id<>${member} AND c.settled_at IS NULL AND c.deadline>now()
          AND (NOT c.google OR c.token_box IS NOT NULL)))`
      }
      ${id ? sql`AND c.id=${id}` : sql.empty()}
      ORDER BY (c.settled_at IS NULL) DESC,(t.id IS NOT NULL) DESC,c.created_at DESC`)
    ).rows;
  }
  async results(member: string, id: string) {
    const [c] = (
      await this.db.execute<Campaign & { commitment: string }>(sql`SELECT * FROM external_campaigns c
      WHERE id=${id} AND mode='draw' AND settled_at IS NOT NULL AND (owner_id=${member}
       OR EXISTS(SELECT 1 FROM external_tickets WHERE campaign=c.id AND member=${member}))`)
    ).rows;
    if (!c) throw new NotFoundException('尚無可查驗的開獎紀錄');
    const rows = (
      await this.db.execute<{ id: string; mine: boolean; won: boolean }>(sql`SELECT id,
      member=${member} AS mine,paid_at IS NOT NULL AS won FROM external_tickets
      WHERE campaign=${id} AND verified_at IS NOT NULL`)
    ).rows;
    const tickets = rows.map((t) => ({
      ticket: lotteryTicket(id, t.id),
      score: rank(id, c.seed, t.id),
      mine: t.mine,
      won: t.won,
    }));
    return {
      id,
      seed: c.seed,
      commitment: c.commitment,
      amount: c.amount,
      slots: c.slots,
      tickets: tickets.sort((a, b) => a.score.localeCompare(b.score)),
    };
  }
  async issue(member: string, id: string) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id);
      if (member === c.owner_id) throw new ConflictException('無法參加自己的活動');
      const old = (
        await tx.execute<{ code: string }>(sql`SELECT code FROM external_tickets WHERE campaign=${id}
        AND member=${member}`)
      ).rows[0];
      if (old) return old;
      if (c.settled_at || +new Date(c.deadline) <= Date.now() || (c.google && !c.token_box))
        throw new ConflictException('目前無法領取識別碼');
      if (
        c.statistics &&
        (
          await tx.execute(sql`SELECT 1 FROM external_tickets WHERE campaign=${id} AND verified_at IS NOT NULL
        HAVING count(*) >= ${c.capacity}`)
        ).rows.length
      )
        throw new ConflictException('此活動已額滿');
      const code = 'QW' + randomBytes(12).toString('hex').toUpperCase();
      await tx.execute(
        sql`INSERT INTO external_tickets(campaign,member,code) VALUES(${id},${member},${code})`,
      );
      return { code };
    });
  }

  async manual(owner: string, id: string, e: Evidence) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id, owner);
      if (c.google) throw new ConflictException('Google 活動僅接受授權同步');
      const result = await this.verify(tx, c, [e]);
      if (!result.accepted) throw new ConflictException('識別碼無效、已核對或這筆回覆已使用');
      return result;
    });
  }

  // Both verification paths use the same row lock, ticket uniqueness and ledger.
  // Ignore unknown codes and repeated response IDs, including edited submissions.
  async verify(tx: DbExecutor, c: Campaign, items: Evidence[], hasMore = false) {
    if (c.settled_at) throw new ConflictException('活動已結算');
    const [stats] = (
      await tx.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM external_tickets
      WHERE campaign=${c.id} AND verified_at IS NOT NULL`)
    ).rows;
    const verified: Payee[] = [];
    for (const e of items) {
      if (verified.length + stats.n >= c.capacity) break;
      const code = normalize(e.code);
      if (!/^QW[A-F0-9]{24}$/.test(code) || !e.reference.trim()) continue;
      const receipt = receiptHash(c.id, e.reference, c.google);
      const created = Date.parse(e.created ?? ''),
        submitted = Date.parse(e.submitted ?? '');
      if (c.google && !(created <= submitted && submitted <= +new Date(c.deadline))) continue;
      const [row] = (
        await tx.execute<Payee>(sql`UPDATE external_tickets SET verified_at=now(),receipt=${receipt}
        WHERE campaign=${c.id} AND code=${code} AND verified_at IS NULL
        ${c.google ? sql`AND issued_at<=${new Date(created).toISOString()}::timestamptz` : sql.empty()}
        AND NOT EXISTS (SELECT 1 FROM external_tickets WHERE campaign=${c.id} AND receipt=${receipt})
        RETURNING id,member`)
      ).rows;
      if (row) verified.push(row);
    }
    if (c.mode === 'fixed' && verified.length) await release(tx, c, verified, false);
    // If a backfill is traversing older pages, a new response can fill the final slot
    // before the previously verified receipts have been read. Keep the grant until then.
    const waiting = hasMore && c.statistics && c.statistics.total < stats.n;
    const closed = stats.n + verified.length === c.capacity && !waiting;
    if (closed) await settle(tx, c);
    return { accepted: verified.length, closed };
  }

  async finish(id: string, owner?: string) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id, owner);
      if (c.settled_at) return { closed: true };
      const [ticket] = (await tx.execute(sql`SELECT 1 FROM external_tickets WHERE campaign=${id} LIMIT 1`))
        .rows;
      if (ticket) {
        if (Date.now() < +new Date(c.deadline)) throw new BadRequestException('已有填答者，請等候截止或額滿');
        if (c.google && (!c.last_sync || +new Date(c.last_sync) < +new Date(c.deadline)))
          throw new ConflictException('請先完成截止後的 Google 同步');
        if (!owner && !c.google && Date.now() < +new Date(c.deadline) + 86400000) return { closed: false };
      }
      await settle(tx, c);
      return { closed: true };
    });
  }
}
