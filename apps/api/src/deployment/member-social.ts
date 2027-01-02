import { createHash, randomUUID } from 'node:crypto';
import { compare } from 'bcryptjs';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { authorizationUrl, memberSubject, randomId, type OAuthClient } from '../auth/oauth-providers';
import type { AppDb } from '../db';
import { memberEmail } from '../common/member-email';
import { validPassphrase } from './member-challenge';
import { confirmContact, requestContact } from './member-contact';
import {
  activeMember,
  eligible,
  liveSession,
  memberColumns,
  permitAttempt,
  recordLogin,
  type Identity,
} from './member-security';
import { insertMember } from './member-registration';

type Provider = 'google' | 'line';
type Session = Identity & { sid: string };
type Flow = {
  provider: Provider;
  nonce: string;
  verifier: string;
  role: Identity['role'];
  survey: string | null;
  bind_session: string | null;
  intent: string | null;
};
const providers: Provider[] = ['google', 'line'];
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const validKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const available = (value?: string) =>
  !!value?.trim() && !/^(your[_-]|example|replace|change[-_]?me|<)/i.test(value.trim());

function socialClient(provider: Provider): OAuthClient | undefined {
  if (!providers.includes(provider)) return;
  const origin = process.env.QW_MEMBER_OAUTH_ORIGIN;
  const local =
    process.env.NODE_ENV !== 'production' &&
    !process.env.RENDER &&
    /^http:\/\/(localhost|127\.0\.0\.1):[0-9]{2,5}$/.test(origin ?? '');
  if (origin !== 'https://quanwen.tw' && !local) return;
  const id = (
    provider === 'google' ? process.env.QW_MEMBER_GOOGLE_CLIENT_ID : process.env.QW_MEMBER_LINE_CHANNEL_ID
  )?.trim();
  const secret = (
    provider === 'google'
      ? process.env.QW_MEMBER_GOOGLE_CLIENT_SECRET
      : process.env.QW_MEMBER_LINE_CHANNEL_SECRET
  )?.trim();
  if (!id || !secret || !available(id) || !available(secret)) return;
  return { id, secret, redirect: origin + '/api/v1/auth/' + provider + '/callback' };
}

class Conflict extends Error {}

export async function memberSocial(
  db: AppDb,
  key: string,
  req: Request,
  res: Response,
  grant: (user: Session) => Response,
  member?: Session,
) {
  const fail = (status: number) => res.status(status).json({ message: '無法完成第三方登入操作' });
  const tester = process.env.QW_MEMBER_OAUTH_TEST_EMAIL;
  const testing = tester !== undefined;
  const configured = providers.filter((p) => socialClient(p));
  if (key === 'GET members/social/providers') return res.json({ providers: configured, testing });
  if (key === 'GET members/social/links' && member) {
    const linked = await db.execute(sql`SELECT provider,linked_at AS "linkedAt", last_login AS "lastLogin",
      confirmed_at IS NOT NULL AS confirmed FROM member_identities WHERE user_id=${member.id} ORDER BY provider`);
    const checked =
      member.passwordless &&
      (
        await db.execute<{ provider: string }>(sql`SELECT provider FROM member_social_checks
      WHERE sid=${member.sid} AND expires>now()`)
      ).rows[0]?.provider;
    return res.json({ providers: configured, testing, checked, links: linked.rows });
  }
  const b = req.body;
  if (key === 'POST members/social/contact' && member) {
    if (!member.passwordless || member.verified || b?.id !== member.id) return fail(403);
    if (typeof b.code === 'string') {
      const result = await confirmContact(db, member, b.code);
      return typeof result === 'number' ? fail(result) : grant(result);
    }
    const email = memberEmail(b.email);
    if (!email) return fail(400);
    const status = await requestContact(db, member, email);
    return status === 202 ? res.status(202).json({ ok: true }) : fail(status);
  }
  if (!b || typeof b !== 'object' || Array.isArray(b) || !providers.includes(b.provider)) return fail(400);
  const provider: Provider = b.provider;
  const client = socialClient(provider);
  const unlink = key === 'POST members/social/unlink';
  const bind = key === 'POST members/social/bind';
  if (!client && !unlink) return fail(503);
  const recheck = key === 'POST members/social/recheck';
  if (recheck && (!member?.passwordless || b.id !== member.id)) return fail(403);
  if (bind || unlink) {
    if (!member || member.id !== b.id || (!member.passwordless && !validPassphrase(b.password)))
      return fail(400);
    if (bind && !member.verified && !member.passwordless) return fail(403);
    if (!(await permitAttempt(db, 'reauth', member.id, 5))) return fail(429);
    const match = sql`id=${member.id} AND role_selected_at=${member.version}::timestamptz
      AND ${activeMember} AND ${liveSession(member.sid)}`;
    if (member.passwordless) {
      const checked = await db.execute(sql`DELETE FROM member_social_checks WHERE sid=${member.sid}
        AND expires>now() AND provider<>${provider} RETURNING sid`);
      if (!checked.rows.length) return fail(403);
    } else {
      const row = (
        await db.execute<{ digest: string }>(sql`SELECT password_hash AS digest FROM users WHERE ${match}`)
      ).rows[0];
      if (!row?.digest || !(await compare(b.password, row.digest))) return fail(403);
    }
    if (unlink) {
      const ok = await db.transaction(async (tx) => {
        if (!(await tx.execute(sql`SELECT id FROM users WHERE ${match} FOR UPDATE`)).rows.length)
          return false;
        if (member.passwordless) {
          const other = provider === 'google' ? 'line' : 'google';
          if (
            !configured.includes(other) ||
            !(
              await tx.execute(sql`SELECT 1 FROM member_identities
            WHERE user_id=${member.id} AND provider=${other} AND confirmed_at IS NOT NULL`)
            ).rows.length
          )
            return false;
        }
        const removed = await tx.execute(
          sql`DELETE FROM member_identities WHERE user_id=${member.id} AND provider=${provider} RETURNING user_id`,
        );
        if (!removed.rows.length) return false;
        await tx.execute(
          sql`UPDATE member_sessions SET revoked=now() WHERE user_id=${member.id} AND id<>${member.sid} AND revoked IS NULL`,
        );
        await tx.execute(sql`DELETE FROM member_oauth_flows WHERE bind_session=${member.sid}`);
        return true;
      });
      return ok ? res.json({ ok: true }) : fail(409);
    }
  }
  if (!client) return fail(503);
  if (bind || recheck || key === 'POST members/social/start') {
    const role = member?.role ?? b.role;
    if (role !== 'surveyor' && role !== 'respondent') return fail(400);
    const survey = member ? null : (b.survey ?? null);
    if (survey !== null && (typeof survey !== 'string' || !uuid.test(survey) || role !== 'respondent'))
      return fail(400);
    if (!(await permitAttempt(db, 'social-start', provider, 60, 100))) return fail(429);
    const intent = recheck
      ? 'recheck'
      : bind
        ? 'bind'
        : b.appeal === true
          ? 'appeal'
          : b.consent === true
            ? 'join'
            : 'login';
    const state = randomId(),
      proof = randomId(),
      nonce = randomId(),
      verifier = randomId();
    await db.execute(sql`DELETE FROM member_oauth_flows WHERE expires<=now()`);
    await db.execute(sql`INSERT INTO member_oauth_flows(proof_digest,state,nonce,verifier,provider,role,survey,bind_session,intent)
      VALUES(${digest(proof)},${state},${nonce},${verifier},${provider},${role},${survey},${member?.sid ?? null},${intent})`);
    return res.json({ proof, redirectUrl: authorizationUrl({ provider, nonce, verifier }, state, client) });
  }
  if (!validKey(b.proof)) return fail(400);
  const proof = digest(b.proof);
  if (key !== (member ? 'POST members/social/finish-bind' : 'POST members/social/finish')) return fail(403);
  if (!validKey(b.state) || typeof b.code !== 'string' || !b.code || b.code.length > 3000) return fail(400);
  // Consume the exact browser + issuer + session before the external code exchange.
  const flow = (
    await db.execute<Flow>(sql`DELETE FROM member_oauth_flows WHERE proof_digest=${proof}
    AND provider=${provider} AND state=${b.state} AND expires>now()
    AND ${member ? sql`bind_session=${member.sid}` : sql`bind_session IS NULL`}
    RETURNING provider,nonce,verifier,role,survey,bind_session,intent`)
  ).rows[0];
  if (!flow) return fail(401);
  let subject: string;
  let address: string | null;
  try {
    const identity = await memberSubject(flow, b.code, client, tester);
    if (identity === null) return fail(403);
    subject = digest(provider + '\0' + identity.sub);
    address = memberEmail(identity.address);
  } catch {
    return fail(401);
  }
  if (member && flow.intent === 'recheck') {
    if (!member.passwordless) return fail(403);
    const checked = await db.execute(sql`INSERT INTO member_social_checks(sid,provider,expires)
      SELECT ${member.sid},${provider},now()+interval '5 minutes' FROM users WHERE id=${member.id}
      AND ${activeMember} AND ${liveSession(member.sid)} AND EXISTS (SELECT 1 FROM member_identities
        WHERE user_id=users.id AND provider=${provider} AND subject_digest=${subject} AND confirmed_at IS NOT NULL)
      ON CONFLICT(sid) DO UPDATE SET provider=excluded.provider,expires=excluded.expires RETURNING sid`);
    return checked.rows.length ? res.json({ checked: true }) : fail(409);
  }
  if (member) {
    if (flow.intent !== 'bind') return fail(401);
    const linked = await db.transaction(async (tx) => {
      const live =
        await tx.execute(sql`SELECT id FROM users WHERE id=${member.id} AND (email_verified OR password_hash IS NULL) AND
        role_selected_at=${member.version}::timestamptz AND ${activeMember} AND ${liveSession(member.sid)} FOR UPDATE`);
      if (!live.rows.length) return false;
      return !!(
        await tx.execute(sql`INSERT INTO member_identities(provider,subject_digest,user_id,confirmed_at)
        VALUES(${provider},${subject},${member.id},now()) ON CONFLICT DO NOTHING RETURNING user_id`)
      ).rows.length;
    });
    return linked ? res.json({ linked: true }) : fail(409);
  }
  const link = (
    await db.execute<{
      user_id: string;
      confirmed: boolean;
    }>(sql`SELECT user_id,confirmed_at IS NOT NULL AS confirmed
    FROM member_identities WHERE provider=${provider} AND subject_digest=${subject}`)
  ).rows[0];
  if (flow.intent === 'appeal') {
    if (!link?.confirmed) return fail(403);
    if (!(await permitAttempt(db, 'social-appeal', link.user_id, 3))) return fail(429);
    const submitted = await db.execute(sql`INSERT INTO member_cases(user_id,kind)
      SELECT id,'appeal' FROM users WHERE id=${link.user_id} AND status='suspended' AND ${eligible}
        AND EXISTS (SELECT 1 FROM member_identities WHERE user_id=users.id AND provider=${provider}
          AND subject_digest=${subject} AND confirmed_at IS NOT NULL)
      ON CONFLICT DO NOTHING RETURNING user_id`);
    if (
      !submitted.rows.length &&
      !(
        await db.execute(sql`SELECT 1 FROM member_cases
      WHERE user_id=${link.user_id} AND kind='appeal' AND resolved IS NULL`)
      ).rows.length
    )
      return fail(409);
    return res.status(202).json({ appealed: true });
  }
  if (!link) {
    if (flow.intent !== 'join') return fail(412);
    if (!(await permitAttempt(db, 'social-enroll', subject, 3, 60))) return fail(429);
    // users.email is unique and non-null. This reserved, non-deliverable
    // address cannot be registered through email or used for recovery.
    const email = address ?? randomUUID() + '@oauth.invalid';
    try {
      const user = await db.transaction(async (tx) => {
        const created = await insertMember(tx, email, flow.role, null, !!address);
        if (!created) throw new Conflict();
        const inserted =
          await tx.execute(sql`INSERT INTO member_identities(provider,subject_digest,user_id,confirmed_at,last_login)
          VALUES(${provider},${subject},${created.id},now(),now()) ON CONFLICT DO NOTHING RETURNING user_id`);
        if (!inserted.rows.length) throw new Conflict();
        return { ...created, sid: await recordLogin(tx, created, req.headers['user-agent']) };
      });
      res.setHeader('X-QW-Survey', flow.survey ?? '');
      return grant(user);
    } catch (e) {
      if (e instanceof Conflict) return fail(409);
      throw e;
    }
  }
  if (!link.confirmed) return fail(403);
  const logged = await db.transaction(async (tx) => {
    const result = (
      await tx.execute<Identity>(sql`UPDATE users SET role=${flow.role},
      role_selected_at=CASE WHEN role=${flow.role} THEN role_selected_at ELSE clock_timestamp() END,updated_at=now()
      WHERE id=${link.user_id} AND ${activeMember} AND (email_verified OR password_hash IS NULL) AND EXISTS(
        SELECT 1 FROM member_identities WHERE user_id=users.id AND provider=${provider}
        AND subject_digest=${subject} AND confirmed_at IS NOT NULL) RETURNING ${memberColumns}`)
    ).rows[0];
    if (!result) return;
    const used = await tx.execute(sql`UPDATE member_identities SET last_login=now()
      WHERE user_id=${result.id} AND provider=${provider} AND subject_digest=${subject} AND confirmed_at IS NOT NULL RETURNING user_id`);
    if (!used.rows.length) throw new Conflict();
    return { ...result, sid: await recordLogin(tx, result, req.headers['user-agent']) };
  });
  if (!logged) return fail(423);
  res.setHeader('X-QW-Survey', flow.survey ?? '');
  return grant(logged);
}
