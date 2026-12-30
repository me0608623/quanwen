import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import type { AppDb } from '../db';
import { blocked } from './coin-monitor';
import { canonicalId } from './member-id';
import { featureFlags } from './member-offers';
import { activeMember, liveSession, permitAttempt, type Identity } from './member-security';
import { noticeText } from './ops-policy';

const prices = new Map([
  ['cat', 0],
  ['bunny', 0],
  ['bear', 0],
  ['fox', 5],
  ['panda', 10],
  ['tiger', 15],
]);
export const communityActions = ['closet', 'wear', 'lounge', 'roster', 'comment', 'hidePost'];

export async function community(
  db: AppDb,
  user: Identity,
  sid: string,
  body: Record<string, unknown>,
  res: Response,
) {
  const uid = user.id;
  const { action, id, skin } = body;
  const fail = (n = 400) => res.status(n).json({ ok: false });
  if (!user.verified) return fail(403);
  if (action === 'closet') {
    const profile = (
      await db.execute(sql`SELECT cash_balance AS balance,
 coalesce((SELECT skin FROM member_portraits WHERE user_id=${uid}),'cat') AS skin,
 (SELECT count(distinct r.survey_id)::int FROM survey_responses r JOIN surveys s ON s.id=r.survey_id
 WHERE r.respondent_id=${uid} AND s.surveyor_id<>${uid} AND (r.status='rewarded' OR
 (r.status='submitted' AND (r.quality_score IS NOT NULL OR r.quality_breakdown @> '{"manuallyApproved":true}'::jsonb)))) AS completed
 FROM wallets WHERE user_id=${uid}`)
    ).rows[0];
    if (!profile) return fail(409);
    const owned = new Set(
      (
        await db.execute(
          sql`SELECT external_ref FROM transactions WHERE user_id=${uid} AND external_provider='member_avatar' AND status='success'`,
        )
      ).rows.map((r) => r.external_ref),
    );
    return res.json({
      ...profile,
      catalog: [...prices].map(([key, price]) => ({
        key,
        price,
        owned: !price || owned.has(uid + ':' + key),
      })),
    });
  }
  if (action === 'wear') {
    if (typeof skin !== 'string' || !prices.has(skin)) return fail();
    if (!(await permitAttempt(db, 'wear', uid, 15))) return fail(429);
    const ref = uid + ':' + skin;
    const status = await db.transaction(async (tx) => {
      const price = prices.get(skin)!;
      if (
        price &&
        body.cost !== 0 &&
        ((await blocked(tx, uid, true)) || !(await featureFlags(tx, true)).rewards)
      )
        return 403;
      if (
        !(
          await tx.execute(
            sql`SELECT id FROM users WHERE id=${uid} AND email_verified AND role_selected_at=${user.version}::timestamptz AND ${activeMember} AND ${liveSession(sid)} FOR UPDATE`,
          )
        ).rows.length
      )
        return 403;
      const wallet = (await tx.execute(sql`SELECT cash_balance FROM wallets WHERE user_id=${uid} FOR UPDATE`))
        .rows[0];
      if (!wallet) return 409;
      const owned =
        !price ||
        (
          await tx.execute(
            sql`SELECT id FROM transactions WHERE user_id=${uid} AND external_provider='member_avatar' AND external_ref=${ref} AND status='success'`,
          )
        ).rows.length > 0;
      if (body.cost !== (owned ? 0 : price)) return 409;
      if (!owned) {
        if (body.confirm !== '兌換頭貼' || Number(wallet.cash_balance) < price) return 409;
        await tx.execute(
          sql`UPDATE wallets SET cash_balance=cash_balance-${price},version=version+1,updated_at=now() WHERE user_id=${uid}`,
        );
        await tx.execute(sql`WITH spent AS (
 INSERT INTO transactions(user_id,type,amount,status,external_provider,external_ref,note,completed_at)
 VALUES(${uid},'coin_spend',${price},'success','member_avatar',${ref},'頭貼兌換',now()) RETURNING id,amount)
 INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
 SELECT id,${'wallet_' + uid},amount,0 FROM spent UNION ALL SELECT id,'avatar_redemption',0,amount FROM spent`);
      }
      await tx.execute(
        sql`INSERT INTO member_portraits(user_id,skin) VALUES(${uid},${skin}) ON CONFLICT(user_id) DO UPDATE SET skin=excluded.skin`,
      );
      return 200;
    });
    return status === 200 ? res.json({ ok: true }) : fail(status);
  }
  if (!canonicalId(id)) return fail();
  // Withdrawal must remain possible even after the author disables the list.
  if (action === 'roster' && body.listed === false) {
    await db.execute(sql`UPDATE survey_guests SET listed=false WHERE survey_id=${id} AND user_id=${uid}`);
    return res.json({ ok: true });
  }
  const content = action === 'comment' ? noticeText(body.content) : null;
  if (action === 'comment' && (!content || /[<>]/.test(content))) return fail();
  if (action === 'roster' && body.listed !== true) return fail();
  if (action === 'hidePost' && !canonicalId(body.post)) return fail();
  if (action !== 'lounge' && !(await permitAttempt(db, 'social', uid, 12))) return fail(429);
  const result = await db.transaction(async (tx) => {
    const room = (
      await tx.execute(sql`SELECT s.surveyor_id=${uid} AS owner,
 coalesce(s.theme->'social'->'roster'='true'::jsonb,false) AS roster,
 coalesce(s.theme->'social'->'discussion'='true'::jsonb,false) AS discussion,
 EXISTS(SELECT 1 FROM survey_guests WHERE survey_id=s.id AND user_id=${uid} AND listed) AS listed,
 EXISTS(SELECT 1 FROM survey_responses WHERE survey_id=s.id AND respondent_id=${uid} AND status IN ('submitted','rewarded','pending_review')) AS answered
 FROM surveys s WHERE s.id=${id} AND s.type='standard' AND s.external_url IS NULL AND s.status IN ('published','closed')
 AND NOT EXISTS(SELECT 1 FROM member_holds h WHERE h.survey_id=s.id) FOR SHARE`)
    ).rows[0];
    if (!room || (room.owner ? user.role !== 'surveyor' : user.role !== 'respondent' || !room.answered))
      return null;
    if (action === 'roster' || action === 'comment') {
      if (action === 'roster' ? !room.roster || room.owner : !room.discussion) return null;
      const list = action === 'roster';
      await tx.execute(sql`INSERT INTO survey_guests(survey_id,user_id,listed) VALUES(${id},${uid},${list})
 ON CONFLICT(survey_id,user_id) DO UPDATE SET listed=survey_guests.listed OR excluded.listed`);
      if (content)
        await tx.execute(sql`INSERT INTO survey_posts(survey_id,user_id,content)
 SELECT ${id},${uid},${content} WHERE NOT EXISTS(SELECT 1 FROM survey_posts WHERE survey_id=${id} AND user_id=${uid} AND content=${content} AND created>now()-interval '1 minute')`);
      return { ok: true };
    }
    if (action === 'hidePost') {
      if (!room.discussion) return null;
      const removed =
        await tx.execute(sql`UPDATE survey_posts SET hidden_at=now() WHERE id=${body.post} AND survey_id=${id}
 AND (user_id=${uid} OR ${room.owner}) AND hidden_at IS NULL RETURNING id`);
      return removed.rows.length ? { ok: true } : null;
    }
    const visible = sql`g.survey_id=${id} AND u.status='active' AND u.deleted_at IS NULL AND
 (g.user_id=s.surveyor_id OR EXISTS(SELECT 1 FROM survey_responses r WHERE r.survey_id=g.survey_id AND r.respondent_id=g.user_id AND r.status IN ('submitted','rewarded','pending_review')))`;
    const alias = sql`CASE WHEN g.user_id=s.surveyor_id THEN '發卷者' ELSE '紙舟 · '||left(g.pen::text,8) END`;
    const people = room.roster
      ? (
          await tx.execute(sql`SELECT ${alias} AS name,g.user_id=${uid} AS mine,count(*) OVER()::int AS total
 FROM survey_guests g JOIN users u ON u.id=g.user_id JOIN surveys s ON s.id=g.survey_id
 WHERE ${visible} AND g.listed ORDER BY mine DESC,g.pen LIMIT 100`)
        ).rows
      : [];
    const posts = room.discussion
      ? (
          await tx.execute(sql`SELECT p.id,p.created,p.content,${alias} AS name,g.user_id=${uid} AS mine
 FROM survey_posts p JOIN survey_guests g USING(survey_id,user_id) JOIN users u ON u.id=g.user_id JOIN surveys s ON s.id=g.survey_id
 WHERE ${visible} AND p.hidden_at IS NULL ORDER BY p.created DESC LIMIT 40`)
        ).rows
      : [];
    return {
      owner: room.owner,
      roster: room.roster,
      discussion: room.discussion,
      listed: room.listed,
      people,
      posts,
    };
  });
  return result ? res.json(result) : fail(403);
}
