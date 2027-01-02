import { voucherAction } from './member-vouchers';
import { community, communityActions } from './member-community';
import { progress, reach } from './member-progress';
import { blocked } from './coin-monitor';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import type { AppDb } from '../db';
import { featureFlags } from './member-offers';
import type { OfficeServices } from './member-office';
import { permitAttempt, type Identity } from './member-security';
import { noticeText, percent } from './ops-policy';
import { evidence } from './evidence';
import { cluster } from './local-outliers';

import { canonicalId } from './member-id';
export { canonicalId };

export async function memberHub(
  db: AppDb,
  user: Identity,
  services: OfficeServices,
  body: Record<string, unknown>,
  res: Response,
  sid: string,
) {
  const { action, id, kind, mark } = body;
  const fail = (n = 400) => res.status(n).json({ ok: false });
  const uid = user.id;
  if (action === 'vouchers' || action === 'claimVoucher' || action === 'openVoucher') {
    if (!user.verified) return fail(403);
    if (!(await permitAttempt(db, 'vouchers', uid, 15, 300))) return fail(429);
    const result = await voucherAction(db, uid, sid, body);
    res.set('Cache-Control', 'private, no-store');
    return result ? res.json(result) : fail(409);
  }
  if (communityActions.includes(String(action))) return community(db,user,sid,body,res);
  if (action === 'home' || action === 'budget') {
    const account = (
      await db.execute(sql`SELECT cash_balance AS balance,locked_cash AS locked,
 EXISTS(SELECT 1 FROM member_staff WHERE user_id=${uid} AND NOT disabled) AS staff,
 EXISTS(SELECT 1 FROM promotion_enterprises WHERE owner_id=${uid} AND status='approved') AS merchant
 FROM wallets WHERE user_id=${uid}`)
    ).rows[0];
    if (!account) return fail(409);
    const flags = await featureFlags(db);
    if (await blocked(db, uid)) {
      flags.rewards = false;
      flags.held = true;
    }
    if (action === 'budget') return res.json({ ...account, flags });
    const enterprise =
      user.role === 'surveyor'
        ? ((
            await db.execute(sql`SELECT name,status,reason FROM promotion_enterprises
      WHERE owner_id=${uid} ORDER BY created_at DESC LIMIT 1`)
          ).rows[0] ?? null)
        : null;
    const tickets = (
      await db.execute(sql`SELECT id,kind,body,created,reply,resolved FROM member_tickets
 WHERE user_id=${uid} ORDER BY (resolved IS NULL) DESC,created DESC LIMIT 20`)
    ).rows;
    const ledger = (
      await db.execute(sql`SELECT id,amount,CASE WHEN external_provider='voucher_void' THEN 'voucher_void' WHEN external_provider='member_voucher' THEN 'voucher' WHEN external_provider IN ('card_buy','card_win','card_return') THEN external_provider WHEN external_provider='member_avatar' THEN 'avatar' WHEN external_provider='member_recall' THEN 'recall' ELSE type::text END AS type,created_at AS created FROM transactions WHERE user_id=${uid}
 AND status='success' AND (type IN ('reward_in','reward_out','refund') OR external_provider IN ('member_voucher','member_grant','member_recall','member_avatar','card_buy','card_win','card_return'))
 ORDER BY created_at DESC LIMIT 30`)
    ).rows;
    const coupons = (
      await db.execute(sql`SELECT id,title,expires_at AS expires,
 CASE WHEN status='active' AND expires_at>now() THEN code END AS code,
 CASE WHEN status='active' AND expires_at<=now() THEN 'expired' ELSE status::text END AS status
 FROM user_coupons WHERE user_id=${uid} ORDER BY (status='active' AND expires_at>now()) DESC,expires_at DESC LIMIT 50`)
    ).rows;
    return res.json({
      ...account,
      enterprise,
      flags,
      role: user.role,
      tickets,
      ledger,
      coupons,
      progress: await progress(db, uid, user.role === 'surveyor'),
    });
  }
  if (action === 'reach' && user.role === 'surveyor') {
    if (!(await permitAttempt(db, 'reach', uid, 6))) return fail(429);
    const range = await reach(db, uid, body.criteria, body.amount);
    return range ? res.json({ range }) : fail();
  }
  if (action === 'marks') {
    const rows = (
      await db.execute<{ survey_id: string; mark: string }>(
        sql`SELECT survey_id,mark FROM member_marks WHERE user_id=${uid} AND mark IS NOT NULL`,
      )
    ).rows;
    return res.json(Object.fromEntries(rows.map((row) => [row.survey_id, row.mark])));
  }
  if (
    action === 'quote' &&
    user.role === 'surveyor' &&
    typeof body.amount === 'number' &&
    Number.isInteger(body.amount) &&
    body.amount >= 0 &&
    body.amount <= 1000
  ) {
    return res.json({ unit: services.wallet.unitCostFor(body.amount) });
  }
  if (
    action === 'mark' &&
    user.role === 'respondent' &&
    canonicalId(id) &&
    (mark === null || mark === 'saved' || mark === 'hidden' || mark === 'later')
  ) {
    if (!(await permitAttempt(db, 'mark', uid, 40, 600))) return fail(429);
    const result = await db.execute(sql`INSERT INTO member_marks(user_id,survey_id,mark)
 SELECT ${uid},id,${mark} FROM surveys WHERE id=${id} AND status='published' AND type='standard' AND surveyor_id<>${uid}
 ON CONFLICT(user_id,survey_id) DO UPDATE SET mark=excluded.mark RETURNING survey_id`);
    return result.rows.length ? res.json({ ok: true }) : fail(409);
  }
  if (action === 'ticket' && (kind === 'grant' || kind === 'report' || kind === 'support')) {
    const note = noticeText(body.note);
    if (!note || (kind === 'report' && !canonicalId(id))) return fail();
    if (
      kind === 'grant' &&
      ((await blocked(db, uid)) || !(await featureFlags(db)).rewards || user.role !== 'surveyor')
    )
      return fail(403);
    if (!(await permitAttempt(db, 'ticket', uid, 4))) return fail(429);
    const result = await db.execute(sql`INSERT INTO member_tickets(user_id,kind,survey_id,body)
 SELECT ${uid},${kind},${kind === 'report' ? id : null},${note} WHERE ${kind !== 'report'} OR EXISTS
 (SELECT 1 FROM surveys WHERE id=${kind === 'report' ? id : null} AND status='published' AND surveyor_id<>${uid})
 ON CONFLICT DO NOTHING RETURNING id`);
    return result.rows.length ? res.json({ ok: true }) : fail(409);
  }
  if (action === 'insight' && canonicalId(id) && user.role === 'surveyor') {
    if (!(await featureFlags(db)).analysis) return fail(403);
    const rows = (
      await db.execute<{
        score: number | null;
        status: string;
        seconds: number | null;
      }>(sql`SELECT quality_score AS score,r.status,r.fill_duration_seconds AS seconds FROM survey_responses r
 JOIN surveys s ON s.id=r.survey_id WHERE s.surveyor_id=${uid} AND s.id=${id} AND r.status<>'in_progress'
 ORDER BY r.submitted_at DESC,r.id LIMIT 1000`)
    ).rows;
    const pending = rows.filter((r) => r.status === 'pending_review').length;
    const rejected = rows.filter((r) => r.status === 'rejected').length;
    return res.json({
      sample: rows.length,
      evidence: evidence(rows),
      pending,
      rejected: percent(rejected, rows.length),
      groups: cluster(rows.map((row) => row.score)),
    });
  }
  return fail();
}
