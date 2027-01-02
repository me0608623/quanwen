import { manageStock } from './voucher-stock';
import { runtime } from '../common/runtime-signals';
import { deskReport, findMember, recall } from './office-tools';
import type { MutualService } from '../mutual/mutual.service';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import type { AppDb } from '../db';
import type { AdminService } from '../admin/admin.service';
import type { ResponsesService } from '../responses/responses.service';
import type { EnterpriseService } from '../responses/enterprises';
import type { AppealsService } from '../responses/appeals.service';
import type { WalletService } from '../wallet/wallet.service';
import { serviceStatus } from '../common/operations';
import { eligible, activeMember, permitAttempt, type Identity } from './member-security';
import { grantCoins } from './launch-ledger';
import { canonicalId } from './member-hub';
import { featureFlags } from './member-offers';
import { mayOperate, noticeText } from './ops-policy';
import { reconcile } from './coin-monitor';
import { confirmation, queueSummary } from './desk-policy';
import { cluster } from './local-outliers';

export type OfficeServices = {
  responses: ResponsesService;
  mutual: MutualService;
  appeals: AppealsService;
  companies: EnterpriseService;
  admin: AdminService;
  wallet: WalletService;
};

// RFC 6238, six digits. Provision a separate random 20-byte seed offline per staff member.
export function validStep(secret: Buffer, otp: unknown, now: number) {
  if (typeof otp !== 'string' || !/^\d{6}$/.test(otp) || secret.length !== 20) return null;
  const current = Math.floor(now / 30000);
  for (const step of [current, current - 1, current + 1]) {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(step));
    const digest = createHmac('sha1', secret).update(buf).digest();
    const value = (digest.readUInt32BE(digest[19]! & 15) & 0x7fffffff) % 1000000;
    if (timingSafeEqual(Buffer.from(String(value).padStart(6, '0')), Buffer.from(otp))) return step;
  }
  return null;
}

async function overview(db: AppDb, role: string, actor: string) {
  const owner = role === 'owner',
    review = mayOperate(role, 'approveResponse');
  const flags = await featureFlags(db);
  const counts = (
    await db.execute(sql`SELECT
 (SELECT count(*)::int FROM users WHERE ${activeMember}) AS members,
 (SELECT count(DISTINCT user_id)::int FROM member_sessions WHERE user_id IN (SELECT id FROM users WHERE ${activeMember}) AND created>now()-interval '7 days') AS weekly,
 (SELECT count(*)::int FROM users WHERE ${activeMember} AND email_verified) AS verified,
 (SELECT count(*)::int FROM survey_responses WHERE submitted_at>now()-interval '24 hours' AND status<>'in_progress') AS received,
 (SELECT count(*)::int FROM surveys WHERE status='published') AS published,
 (SELECT count(*)::int FROM survey_responses WHERE status='pending_review') AS pending,
 (SELECT count(*)::int FROM member_mail WHERE state IN ('queued','sending')) AS queued,
 (SELECT count(*)::int FROM member_mail WHERE state='failed' AND created>now()-interval '24 hours') AS failed`)
  ).rows[0];
  const funds = owner
    ? (
        await db.execute(sql`SELECT
 (SELECT coalesce(sum(amount),0) FROM transactions WHERE external_provider='member_grant' AND created_at>now()-interval '24 hours') AS issued,
 (SELECT coalesce(sum(amount),0) FROM transactions WHERE external_provider='member_grant' AND status='success') AS total,
 (SELECT coalesce(sum(CASE WHEN external_provider='member_recall' THEN -amount ELSE amount END),0) FROM transactions WHERE external_provider IN ('member_grant','member_recall') AND status='success' AND created_at>now()-interval '168 hours') AS netweek,
 (SELECT coalesce(sum(amount),0) FROM transactions WHERE type='reward_in' AND status='success' AND completed_at>now()-interval '168 hours' AND user_id IN(SELECT id FROM users WHERE ${eligible})) AS flowweek,
 (SELECT coalesce(sum(amount),0) FROM transactions WHERE external_provider='member_recall' AND status='success') AS recalled,
 (SELECT coalesce(sum(cash_balance),0) FROM wallets WHERE user_id IN (SELECT id FROM users WHERE ${eligible})) AS available,
 (SELECT coalesce(sum(locked_cash),0) FROM wallets WHERE user_id IN (SELECT id FROM users WHERE ${eligible})) AS locked,
 (SELECT coalesce(sum(amount),0) FROM transactions WHERE type='reward_in' AND status='success' AND user_id IN(SELECT id FROM users WHERE ${eligible})) AS paid,
 (SELECT coalesce(sum(amount),0) FROM transactions WHERE type='refund' AND status='success' AND user_id IN(SELECT id FROM users WHERE ${eligible})) AS returned,
 (SELECT count(*) FROM member_alerts WHERE resolved IS NULL AND kind IN ('balance','journal')) AS held,
 (SELECT max(checked) FROM member_checks) AS checked,
 (SELECT count(*) FROM (SELECT t.id FROM transactions t LEFT JOIN journal_entries j ON j.transaction_id=t.id
 WHERE t.external_provider IN ('member_grant','member_recall') GROUP BY t.id,t.amount HAVING count(j.id)<>2 OR sum(j.credit_amount)<>t.amount OR sum(j.debit_amount)<>t.amount) a) AS anomalies`)
      ).rows[0]
    : null;
  const alerts = owner
    ? (
        await db.execute(sql`SELECT id,user_id AS uid,kind,magnitude,created,seen FROM member_alerts
  WHERE resolved IS NULL AND user_id<>${actor} ORDER BY (kind IN ('journal','balance')) DESC,created LIMIT 50`)
      ).rows
    : [];
  const tickets = (
    await db.execute(sql`SELECT t.id,kind,body,created,survey_id,(SELECT title FROM surveys WHERE id=t.survey_id) AS title FROM member_tickets t
 WHERE resolved IS NULL AND user_id<>${actor} AND (kind<>'grant' OR ${owner}) ORDER BY created LIMIT 50`)
  ).rows;
  const holds = review
    ? (
        await db.execute(
          sql`SELECT s.id,s.title FROM member_holds h JOIN surveys s ON s.id=h.survey_id WHERE s.status='paused' AND s.surveyor_id<>${actor} ORDER BY h.created LIMIT 50`,
        )
      ).rows
    : [];
  const cases = owner
    ? (
        await db.execute(sql`SELECT user_id AS id,created FROM member_cases WHERE kind='appeal'
 AND resolved IS NULL AND user_id<>${actor} ORDER BY created LIMIT 50`)
      ).rows
    : [];
  const companies = owner
    ? (
        await db.execute(sql`SELECT id,name,website,status,created_at AS created FROM promotion_enterprises
 WHERE status IN ('pending','approved') AND owner_id<>${actor} ORDER BY (status='pending') DESC,created_at LIMIT 50`)
      ).rows
    : [];
  const reviews = review
    ? (
        await db.execute(sql`SELECT r.id,coalesce(a.created_at,r.submitted_at) AS created,r.quality_score AS score,r.fill_duration_seconds AS seconds,
 s.title,a.id AS appeal,left(a.reason,300) AS reason FROM survey_responses r JOIN surveys s ON r.survey_id=s.id
 LEFT JOIN response_appeals a ON a.response_id=r.id AND a.status='pending'
 WHERE (r.status='pending_review' OR a.id IS NOT NULL) AND r.respondent_id<>${actor} AND s.surveyor_id<>${actor}
 ORDER BY r.submitted_at LIMIT 50`)
      ).rows
    : [];
  const listings = review
    ? (
        await db.execute(sql`SELECT s.id,s.title,s.updated_at::text AS revision,
  (SELECT json_agg(left(q.title,140) ORDER BY q.sort_order) FROM survey_questions q WHERE q.survey_id=s.id) AS questions
  FROM surveys s WHERE status='published' AND type='standard' AND surveyor_id<>${actor}
  AND NOT EXISTS(SELECT FROM member_audit a WHERE a.action='screen' AND a.subject=s.id::text AND a.state='done' AND a.revision=s.updated_at::text)
  ORDER BY s.published_at,s.id LIMIT 10`)
      ).rows
    : [];
  const groups =
    review && flags.analysis
      ? cluster(
          (
            await db.execute(
              sql`SELECT quality_score FROM survey_responses WHERE quality_score IS NOT NULL ORDER BY submitted_at DESC,id LIMIT 1000`,
            )
          ).rows.map((r) => r.quality_score),
        )
      : null;
  const audit = owner
    ? (
        await db.execute(
          sql`SELECT left(actor::text,8) AS operator,action,subject,state,reason,created FROM member_audit ORDER BY created DESC LIMIT 30`,
        )
      ).rows
    : [];
  const now = Date.now();
  const { requests, errors, p95, dbP95, submitP95 } = runtime.snapshot();
  const summarize = (items: Record<string, unknown>[], kind: string) =>
    items.map((row) => ({
      kind: String(row.kind ?? (row.appeal ? 'appeal' : kind)),
      created: row.created as Date,
    }));
  const pending = [
    ...summarize(tickets, 'support'),
    ...summarize(cases, 'appeal'),
    ...summarize(
      companies.filter((c) => c.status === 'pending'),
      'enterprise',
    ),
    ...summarize(reviews, 'review'),
  ];
  const actions = [
    'feature',
    'enterprise',
    'suspend',
    'recall',
    'screen',
    'grantCoins',
    'restore',
    'decline',
    'pauseSurvey',
    'denyResponse',
    'approveResponse',
    'resolveAlert',
    'closeTicket',
  ].filter((a) => mayOperate(role, a));
  return {
    calibration:
      review && flags.analysis
        ? (
            await db.execute(sql`WITH samples AS (
 SELECT DISTINCT ON(subject) initial_score,action,appealed FROM member_audit
 WHERE state='done' AND action IN ('approveResponse','denyResponse') AND appealed IS NOT NULL AND created>now()-interval '90 days'
 ORDER BY subject,created DESC,id DESC)
 SELECT count(*)::int AS reviewed,count(*) FILTER(WHERE appealed)::int AS appeals,
 count(*) FILTER(WHERE appealed AND action='approveResponse')::int AS reversed,
 count(*) FILTER(WHERE NOT appealed AND initial_score BETWEEN 0 AND 59)::int AS low,
 count(*) FILTER(WHERE NOT appealed AND initial_score BETWEEN 0 AND 59 AND action='approveResponse')::int AS cleared FROM samples`)
          ).rows[0]
        : null,
    latency: owner ? { requests, errors, p95, dbP95, submitP95 } : null,
    report: owner ? await deskReport(db) : [],
    listings,
    queue: queueSummary(pending, now),
    updated: new Date(now),
    confirmations: Object.fromEntries(actions.map((a) => [a, confirmation(a)])),
    role,
    counts,
    alerts,
    funds,
    tickets,
    holds,
    cases,
    companies,
    reviews,
    groups,
    flags,
    audit,
    health: owner ? await serviceStatus(db) : null,
  };
}

export async function memberOffice(
  db: AppDb,
  user: Identity,
  sid: string,
  svc: OfficeServices,
  b: Record<string, unknown>,
  res: Response,
) {
  const actor = user.id;
  const fail = (n = 403) => res.status(n).json({ ok: false });
  const { action, id } = b;
  const staff = (
    await db.execute<{
      scope: string;
      live: boolean;
    }>(sql`SELECT scope,(sid=${sid} AND until_at>now()) AS live
 FROM member_staff WHERE user_id=${actor} AND NOT disabled`)
  ).rows[0];
  if (!staff) return fail();
  const role = staff.scope;
  if (action === 'unlock') {
    if (!(await permitAttempt(db, 'office', actor, 5))) return fail(429);
    const seed = (
      await db.execute<{ secret: Buffer }>(
        sql`SELECT secret FROM member_staff WHERE user_id=${actor} AND NOT disabled`,
      )
    ).rows[0];
    const step = seed && validStep(seed.secret, b.otp, Date.now());
    if (
      !step ||
      !(
        await db.execute(sql`UPDATE member_staff SET last_step=${step},sid=${sid},until_at=now()+interval '10 minutes'
 WHERE user_id=${actor} AND NOT disabled AND secret=${seed.secret} AND (last_step IS NULL OR last_step<${step}) RETURNING user_id`)
      ).rows.length
    )
      return fail();
    await db.execute(
      sql`INSERT INTO member_audit(actor,action,subject,reason,state) VALUES(${actor},'unlock','office','二次驗證','done')`,
    );
    return res.json({ ok: true });
  }
  if (!staff.live || typeof action !== 'string' || !mayOperate(role, action)) return fail();
  if (action === 'lock') {
    await db.execute(
      sql`UPDATE member_staff SET sid=NULL,until_at=NULL WHERE user_id=${actor} AND sid=${sid}`,
    );
    return res.json({ ok: true });
  }
  if (!(await permitAttempt(db, action === 'overview' ? 'office-read' : 'office-action', actor, 40)))
    return fail(429);
  if (action === 'overview') return res.json(await overview(db, role, actor));
  if (['voucherInventory', 'voucherImport', 'voucherSwitch', 'voucherVoid'].includes(action)) {
    const result = await manageStock(db, actor, sid, b);
    return result ? res.json(result) : fail(409);
  }
  if (action === 'lookup') {
    if (!(await permitAttempt(db, 'member-search', actor, 8))) return fail(429);
    const term = typeof b.term === 'string' ? b.term.trim().toLowerCase() : '';
    if (term.length > 254 || (!canonicalId(term) && !/^\S+@[^@\s]+\.[^@\s]+$/.test(term))) return fail(400);
    return res.json({ member: await findMember(db, actor, term) });
  }
  const challenge = confirmation(action);
  if (challenge && b.confirm !== challenge) return fail(400);
  const note = noticeText(b.note);
  if (!note || typeof id !== 'string' || id === actor) return fail(400);
  if (action === 'runCheck') {
    if (id !== 'daily' || !(await permitAttempt(db, 'coin-recheck', actor, 2, 6))) return fail(429);
  } else if (action === 'feature') {
    if (!['analysis', 'mutual', 'merchant', 'rewards'].includes(id) || typeof b.enabled !== 'boolean')
      return fail(400);
  } else if (!canonicalId(id)) return fail(400);
  if (action === 'recall') {
    if (await recall(db, actor, sid, id, b.amount, note)) return res.json({ ok: true });
    await db.execute(
      sql`INSERT INTO member_audit(actor,action,subject,reason,state) VALUES(${actor},'recall',${id},'撤回條件不符','failed')`,
    );
    return fail(409);
  }
  if (action === 'grantCoins') {
    if (typeof b.amount !== 'number') return fail(400);
    if (await grantCoins(db, actor, sid, id, b.amount, note)) return res.json({ ok: true });
    await db.execute(
      sql`INSERT INTO member_audit(actor,action,subject,reason,state) VALUES(${actor},'grantCoins',${id},'核發未完成，請檢查資格、額度與案件狀態','failed')`,
    );
    return fail(409);
  }
  // Services own their transactions. Persist intent first so interrupted decisions remain visible.
  const log = (
    await db.execute<{
      id: string;
    }>(sql`INSERT INTO member_audit(actor,action,subject,reason)
 VALUES(${actor},${action},${id},${(action === 'pauseSurvey' && b.release === true ? '解除暫停 · ' : action === 'feature' ? (b.enabled ? '啟用 · ' : '停用 · ') : action === 'enterprise' ? String(b.status).slice(0, 10) + ' · ' : '') + note}) RETURNING id`)
  ).rows[0]!;
  let initial: number | null = null,
    appealed: boolean | null = null;
  let ok = false;
  try {
    switch (action) {
      case 'screen':
        ok =
          typeof b.revision === 'string' &&
          !!(
            await db.execute(sql`SELECT id FROM surveys WHERE id=${id} AND updated_at::text=${b.revision}
          AND surveyor_id<>${actor} AND status='published' AND type='standard'`)
          ).rows.length;
        break;
      case 'runCheck':
        ok = await reconcile(db, true);
        break;
      case 'resolveAlert':
        ok = await reconcile(db, { id, actor });
        break;
      case 'feature':
        ok = !!(
          await db.execute(
            sql`UPDATE member_features SET enabled=${b.enabled} WHERE name=${id} RETURNING name`,
          )
        ).rows.length;
        break;
      case 'suspend':
      case 'restore':
      case 'decline':
        ok =
          (
            await db.execute(
              sql`SELECT review_member(${id},${action}) AS ok WHERE NOT EXISTS(SELECT 1 FROM member_staff WHERE user_id=${id})`,
            )
          ).rows[0]?.ok === true;
        break;
      case 'reply':
      case 'closeTicket':
        ok = !!(
          await db.execute(sql`UPDATE member_tickets SET reply=${note},resolved=now()
 WHERE id=${id} AND resolved IS NULL AND user_id<>${actor} AND (kind<>'grant' OR ${role === 'owner'}) RETURNING id`)
        ).rows.length;
        break;
      case 'pauseSurvey':
        if (b.release === true) {
          // Release only the administrative hold. The owner must re-publish with current checks.
          ok = !!(
            await db.execute(sql`DELETE FROM member_holds WHERE survey_id=${id}
 AND EXISTS(SELECT 1 FROM surveys WHERE id=${id} AND surveyor_id<>${actor} AND status='paused') RETURNING survey_id`)
          ).rows.length;
          break;
        }
        ok = await db.transaction(async (tx) => {
          if (
            !(
              await tx.execute(sql`UPDATE surveys SET status='paused',updated_at=now() WHERE id=${id}
 AND surveyor_id<>${actor} AND status='published' AND type='standard' RETURNING id`)
            ).rows.length
          )
            return false;
          await tx.execute(sql`INSERT INTO member_holds(survey_id) VALUES(${id}) ON CONFLICT DO NOTHING`);
          return true;
        });
        break;
      case 'enterprise':
        if (
          (b.status === 'approved' || b.status === 'rejected' || b.status === 'revoked') &&
          note.length <= 240
        ) {
          const registration = b.status === 'approved' ? b.registration : undefined;
          if (b.status === 'approved' && (typeof registration !== 'string' || !/^\d{8}$/.test(registration)))
            break;
          await svc.companies.review(
            { role: 'admin', id: actor },
            id,
            { status: b.status, reason: note },
            typeof registration === 'string' ? registration : undefined,
          );
          ok = true;
        }
        break;
      case 'approveResponse':
      case 'denyResponse': {
        const pending = (
          await db.execute<{
            appeal: string | null;
            score: number | null;
          }>(sql`SELECT r.quality_score AS score,a.id AS appeal FROM survey_responses r JOIN surveys s ON s.id=r.survey_id
 LEFT JOIN response_appeals a ON a.response_id=r.id AND a.status='pending'
 WHERE r.id=${id} AND r.respondent_id<>${actor} AND s.surveyor_id<>${actor} AND (r.status='pending_review' OR a.id IS NOT NULL)`)
        ).rows[0];
        if (!pending || pending.appeal !== (b.appeal ?? null)) break;
        initial = pending.score;
        appealed = !!pending.appeal;
        const approve = action === 'approveResponse';
        if (pending.appeal) {
          if (approve) await svc.appeals.approveAppeal(pending.appeal, actor, note);
          else await svc.appeals.dismissAppeal(pending.appeal, actor, note);
        } else if ((await svc.mutual.reviewIfMutual(id, approve, note)) == null) {
          if (approve) await svc.responses.approvePendingResponse(id);
          else await svc.admin.rejectResponse(id, note, true);
        }
        ok = true;
      }
    }
  } finally {
    await db.execute(
      sql`UPDATE member_audit SET initial_score=${initial},appealed=${appealed},revision=${ok && action === 'screen' ? b.revision : null},state=${ok ? 'done' : 'failed'} WHERE id=${log.id}`,
    );
  }
  return ok ? res.json({ ok: true }) : fail(409);
}
