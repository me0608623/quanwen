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
import type { Layout, SourceState } from './source-watch';
import { checkLedger, largeBudget, requireHistory, drawBlocked, limits } from './guards';
import { screen, type Issued } from './screen';
import { refreshSamples } from './samples';
import type { Column } from './form-statistics';
import { formLink } from './setup';
import { emptySummary, type Summary } from './form-statistics';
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
    sheet: z.boolean().optional(),
    reviewAll: z.boolean().optional(),
    research: z.boolean().optional(),
    mode: z.enum(['fixed', 'draw']),
    amount: z.number().int().min(1).max(1000),
    capacity: z.number().int().min(1).max(500),
    slots: z.number().int().min(1).max(500),
    days: z.number().int().min(1).max(90),
  })
  .strict()
  .refine((d) => !d.sheet || d.google)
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
    flag: z.boolean().optional(),
  })
  .strict();
export type Campaign = Budget & {
  review_all: boolean;
  source_status: SourceState | null;
  source_layout: Layout | null;
  source_scan: string | null;
  research: boolean;
  created_at: Date;
  refunded: number | null;
  cursor_token: string | null;
  audit_result: { ok: boolean } | null;
  mode: 'fixed' | 'draw';
  capacity: number;
  seed: string;
  deadline: Date;
  settled_at: Date | null;
  google: boolean;
  sheet: boolean;
  token_box: string | null;
  lease: string | null;
  last_sync: Date | null;
  statistics: Summary | null;
};
export type Evidence = {
  sourceRow?: number;
  code: string;
  reference: string;
  flag?: boolean;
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
export const rank = (id: string, seed: string, entry: string) =>
  digest([seed, lotteryTicket(id, entry)].join('|'));
export async function settle(tx: DbExecutor, c: Campaign) {
  if (c.audit_result?.ok === false) throw new ConflictException('對帳異常，已暫停結算');
  const unresolved = await tx.execute(
    sql`SELECT 1 FROM external_tickets WHERE campaign=${c.id} AND review_state IN ('pending','appealed','declined') LIMIT 1`,
  );
  if (unresolved.rows.length) throw new ConflictException('仍有待複核或申訴中的回覆，暫緩結算。');
  await checkLedger(tx, c);
  if (await drawBlocked(tx, c)) throw new ConflictException('已核對的抽獎回覆有變更或缺漏，請還原後補同步。');
  const pool =
    c.mode === 'draw'
      ? (
          await tx.execute<Payee>(sql`SELECT id,member FROM external_tickets
      WHERE campaign=${c.id} AND verified_at IS NOT NULL`)
        ).rows
      : [];
  pool.sort((a, b) => rank(c.id, c.seed, a.id).localeCompare(rank(c.id, c.seed, b.id)));
  const refund = await release(tx, c, pool.slice(0, c.slots), true);
  await tx.execute(sql`UPDATE external_campaigns SET settled_at=now(),refunded=${refund},audit_result=NULL,audited_at=NULL,
    token_box=NULL,lease=NULL,lease_until=NULL,cursor_token=NULL,grant_id=NULL WHERE id=${c.id}`);
  await tx.execute(sql`DELETE FROM external_consent WHERE campaign=${c.id}`);
}

@Injectable()
export class Campaigns {
  constructor(@Inject(DB) private readonly db: AppDb) {}
  async health(owner: string, id: string) {
    const [row] = (
      await this.db
        .execute(sql`SELECT source_status AS state,source_layout AS outline,sync_failures AS failures,last_scan AS scanned,
  (SELECT coalesce(jsonb_agg(s ORDER BY s.id DESC),'[]'::jsonb) FROM (SELECT id,observed_at AS at,summary FROM external_sync_log WHERE campaign=c.id ORDER BY id DESC LIMIT 40) s) AS log
  FROM external_campaigns c WHERE id=${id} AND owner_id=${owner} AND google`)
    ).rows;
    if (!row) throw new NotFoundException('找不到此連線');
    return row;
  }
  async conflicts(owner: string, id: string, page: number) {
    const { rows } = await this.db
      .execute(sql`SELECT o.issue,o.issue_kind,o.detected_at,o.seen_at,o.source_row,
      right(t.code,6) AS suffix, t.paid_at IS NOT NULL AS paid, t.verified_at IS NOT NULL AS verified
      FROM external_observations o JOIN external_campaigns c ON c.id=o.campaign
      LEFT JOIN external_tickets t ON t.campaign=o.campaign AND (t.receipt=o.receipt OR t.review_ref=o.receipt)
      WHERE o.campaign=${id} AND c.owner_id=${owner} AND o.issue IS NOT NULL
      ORDER BY o.detected_at DESC,o.issue LIMIT 11 OFFSET ${page * 10}`);
    return { items: rows.slice(0, 10), more: rows.length > 10 };
  }
  async acknowledge(owner: string, id: string, issue: string) {
    const result = await this.db
      .execute(sql`UPDATE external_observations o SET seen_at=coalesce(seen_at,now())
      FROM external_campaigns c WHERE c.id=${id} AND c.owner_id=${owner} AND o.campaign=c.id
      AND o.issue=${issue} RETURNING seen_at`);
    if (!result.rows.length) throw new NotFoundException('異動已處理或已變更，請更新清單。');
    return { seen: true };
  }
  async create(owner: string, d: z.infer<typeof createInput>) {
    const id = randomUUID(),
      seed = randomBytes(32).toString('hex');
    const source = formLink(d.link, d.google && !d.sheet);
    const proof = commitment(id, d.amount, d.slots, seed);
    return this.db.transaction(async (tx) => {
      const created = await tx.execute(sql`INSERT INTO external_campaigns
        (id,owner_id,request_id,title,link,mode,amount,capacity,slots,seed,commitment,deadline,google,sheet,prefill_key,research,review_all,statistics)
        VALUES(${id},${owner},${d.requestId},${d.title},${source.link},${d.mode},${d.amount},${d.capacity},
          ${d.slots},${seed},${proof},now()+${d.days}::int*interval '1 day',${d.google},${!!d.sheet},${source.key},${!!d.research},${d.google && !!d.reviewAll},
          ${d.research ? JSON.stringify(emptySummary()) : null}::jsonb)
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
      c.prefill_key,c.research,c.deadline,c.deadline<=now() AS expired,c.settled_at,c.refunded,c.google,c.sheet,c.review_all,c.commitment,
      c.token_box IS NOT NULL AS connected, c.owner_id=${member} AS owner,
      CASE WHEN c.owner_id=${member} THEN c.last_sync END AS last_sync,
      CASE WHEN c.owner_id=${member} AND c.token_box IS NOT NULL THEN c.grant_expires END AS grant_expires,
      CASE WHEN c.owner_id=${member} AND c.token_box IS NOT NULL THEN c.grant_at END AS grant_at,
      CASE WHEN c.owner_id=${member} THEN c.form_outline END AS form_outline,
      CASE WHEN c.owner_id=${member} AND c.token_box IS NOT NULL THEN
        json_build_object('next',c.next_sync,'pages',c.sync_pages,'rows',c.sync_rows,
          'busy',coalesce(c.lease_until>now(),false),'more',c.cursor_token IS NOT NULL) END AS sync_detail,
      c.statistics IS NOT NULL AS collecting,
      stats.verified+stats.reviewing>=c.capacity AS filled,
      CASE WHEN c.owner_id=${member} THEN c.sync_error END AS sync_error,
      CASE WHEN c.owner_id=${member} THEN coalesce(c.form_id,c.archived_form_id) END AS form_id,
      CASE WHEN c.owner_id=${member} THEN stats.issued END AS issued,
      CASE WHEN c.owner_id=${member} THEN c.audit_result END AS audit_result,
      CASE WHEN c.owner_id=${member} THEN c.audited_at END AS audited_at,
      CASE WHEN c.owner_id=${member} THEN stats.reviewing END AS reviewing,
      CASE WHEN c.owner_id=${member} THEN stats.rejected END AS rejected,
      CASE WHEN c.owner_id=${member} AND c.research THEN
        (SELECT count(*)::int FROM external_samples WHERE campaign=c.id) END AS source_count,
      CASE WHEN c.owner_id=${member} THEN
        (SELECT count(*)::int FROM external_observations WHERE campaign=c.id AND issue IS NOT NULL) END AS conflicts,
      t.issued_at,stats.verified,stats.paid,t.code,t.verified_at,t.paid_at,t.id AS ticket_id,
      t.review_state,t.review_reason,t.decision,t.review_at
      FROM external_campaigns c
      LEFT JOIN external_tickets t ON t.campaign=c.id AND t.member=${member}
      CROSS JOIN LATERAL (SELECT count(*)::int issued,count(verified_at)::int verified,count(paid_at)::int paid,
        count(*) FILTER(WHERE review_state='rejected')::int rejected,
        count(*) FILTER(WHERE review_state IN ('pending','declined','appealed'))::int reviewing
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
  async issue(member: string, id: string, browser?: string) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id);
      if (member === c.owner_id) throw new ConflictException('無法參加自己的活動');
      const old = (
        await tx.execute<{ code: string }>(sql`SELECT code FROM external_tickets WHERE campaign=${id}
        AND member=${member}`)
      ).rows[0];
      if (old) return old;
      if (c.audit_result?.ok === false) throw new ConflictException('對帳作業中，暫時無法領碼');
      if (c.settled_at || +new Date(c.deadline) <= Date.now() || (c.google && !c.token_box))
        throw new ConflictException('目前無法領取識別碼');
      if (
        (
          await tx.execute(sql`SELECT 1 FROM external_tickets WHERE campaign=${id} AND (verified_at IS NOT NULL OR review_state IN ('pending','declined','appealed'))
        HAVING count(*) >= ${c.capacity}`)
        ).rows.length
      )
        throw new ConflictException('此活動已額滿');
      const code = 'QW' + randomBytes(12).toString('hex').toUpperCase();
      await tx.execute(
        sql`INSERT INTO external_tickets(campaign,member,code,browser_hash) VALUES(${id},${member},${code},${browser ? digest('external-device:' + browser) : null})`,
      );
      return { code };
    });
  }

  async manual(owner: string, id: string, e: Evidence) {
    return this.db.transaction(async (tx) => {
      const c = await locked(tx, id, owner);
      if (c.google) throw new ConflictException('Google 活動僅接受授權同步');
      const result = await this.verify(tx, c, [e]);
      if (!result.accepted && !result.held) throw new ConflictException('識別碼無效、已核對或這筆回覆已使用');
      return result;
    });
  }

  // Both verification paths use the same row lock, ticket uniqueness and ledger.
  // Ignore unknown codes and repeated response IDs, including edited submissions.
  async verify(tx: DbExecutor, c: Campaign, items: Evidence[], hasMore = false, columns: Column[] = []) {
    if (c.settled_at) throw new ConflictException('活動已結算');
    if (c.audit_result?.ok === false) throw new ConflictException('對帳異常，已暫停核對');
    const [stats] = (
      await tx.execute<{ n: number; reserved: number }>(sql`SELECT count(verified_at)::int AS n,
        count(*) FILTER(WHERE review_state IN ('pending','declined','appealed'))::int reserved
        FROM external_tickets WHERE campaign=${c.id}`)
    ).rows;
    const verified: Payee[] = [];
    let held = 0;
    let large: boolean | undefined;
    for (const e of items) {
      if (verified.length + held + stats.reserved + stats.n >= c.capacity) break;
      const code = normalize(e.code);
      if (!/^QW[A-F0-9]{24}$/.test(code) || !e.reference.trim()) continue;
      const receipt = receiptHash(c.id, e.reference, c.google);
      const created = Date.parse(e.created ?? ''),
        submitted = Date.parse(e.submitted ?? '');
      if (c.google && !(created <= submitted && submitted <= +new Date(c.deadline))) continue;
      const [row] = (
        await tx.execute<Issued>(sql`SELECT id,member,issued_at,browser_hash FROM external_tickets
        WHERE campaign=${c.id} AND code=${code} AND verified_at IS NULL AND review_state IS NULL
        ${c.google ? sql`AND issued_at<=${new Date(created).toISOString()}::timestamptz` : sql.empty()}
        AND NOT EXISTS(SELECT 1 FROM external_observations WHERE campaign=${c.id} AND receipt=${receipt} AND (missing OR altered))
        AND NOT EXISTS(SELECT 1 FROM external_tickets WHERE campaign=${c.id} AND (receipt=${receipt} OR review_ref=${receipt}))
        FOR UPDATE`)
      ).rows;
      if (!row) continue;
      if (large === undefined) {
        await checkLedger(tx, c);
        large = await largeBudget(tx, c);
      }
      const delay = large || (await requireHistory(tx, c, row.member));
      const reason = [
        await screen(tx, c, row, e, columns),
        large ? '大額獎勵，等待平台獨立複核' : delay ? '需平台核對獎勵資格' : '',
      ]
        .filter(Boolean)
        .join('、');
      if (reason) {
        await tx.execute(sql`UPDATE external_tickets SET review_state='pending',review_ref=${receipt},
          platform_review=${delay},approve_after=CASE WHEN ${delay} THEN now()+${limits.wait}::int*interval '1 minute' ELSE NULL END,
          review_reason=${reason},review_at=now() WHERE id=${row.id}`);
        held++;
        continue;
      }
      await tx.execute(
        sql`UPDATE external_tickets SET verified_at=now(),receipt=${receipt} WHERE id=${row.id}`,
      );
      verified.push(row);
    }
    if (c.mode === 'fixed' && verified.length) await release(tx, c, verified, false);
    // If a backfill is traversing older pages, a new response can fill the final slot
    // before the previously verified receipts have been read. Keep the grant until then.
    const waiting = hasMore && (c.google || c.research || (c.statistics && c.statistics.total < stats.n));
    const closed = stats.n + verified.length === c.capacity && !waiting && !(await drawBlocked(tx, c));
    if (closed) await settle(tx, c);
    if (verified.length && c.research && c.statistics && !c.google)
      await refreshSamples(tx, c.id, c.statistics);
    if (held || verified.length)
      await tx.execute(sql`UPDATE external_campaigns SET audited_at=NULL,audit_result=NULL WHERE id=${c.id}`);
    return { accepted: verified.length, closed, ...(held ? { held } : {}) };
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
