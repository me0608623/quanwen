import { insertMember } from './member-registration';
import { memberSocial } from './member-social';
import { memberHub } from './member-hub';
import { memberOffice, type OfficeServices } from './member-office';
import { memberRoute, featureFor } from './launch-policy';
import { featureFlags } from './member-offers';
import type { JwtService } from '@nestjs/jwt';
import type { Request, Response, NextFunction } from 'express';
import { randomBytes } from 'node:crypto';
import { compare, hash } from 'bcryptjs';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { memberEmail } from '../common/member-email';

import { validPassphrase } from './member-challenge';
import { issueMail, mailReady } from './member-mail';
import { memberRecovery } from './member-recovery';
import { parseDetails } from './member-details';

type Role = 'respondent' | 'surveyor';
import {
  type Identity,
  activeMember as active,
  memberColumns as columns,
  eligible,
  devices,
  liveSession,
  permitAttempt,
  protectAccount,
  recordLogin,
} from './member-security';
import { requiresVerified } from './member-policy';
const roleOK = (role: unknown): role is Role => role === 'respondent' || role === 'surveyor';
const audience = 'qw-members-v1';
function readEntry(body: Record<string, unknown>, register: boolean) {
  if (!body || Object.keys(body).length !== (register ? 4 : 3) || (register && body.consent !== true)) return;
  const { password, role } = body;
  const email = memberEmail(body.email);
  if (!email || !roleOK(role) || !validPassphrase(password)) return;
  return { email, role, password };
}

async function registerMember(db: AppDb, email: string, role: Role, password: string) {
  const digest = await hash(password, 12);
  return db.transaction((tx) => insertMember(tx, email, role, digest));
}

export function memberAccess(
  db: AppDb,
  jwt: JwtService,
  allowed: (key: string, role: string) => boolean,
  services?: OfficeServices,
) {
  const recover = memberRecovery(db, active);
  let running = 0;
  let dummy: Promise<string> | undefined;
  const selectRole = async (user: Identity, role: Role, agent: unknown, previous?: string) =>
    db.transaction(async (tx) => {
      const changed = (
        await tx.execute<Identity>(sql`UPDATE users SET role=${role},
        role_selected_at=CASE WHEN role=${role} THEN role_selected_at ELSE clock_timestamp() END,updated_at=now()
        WHERE id=${user.id} AND role_selected_at=${user.version}::timestamptz AND ${active}
        AND ${previous ? liveSession(previous) : sql`true`} RETURNING ${columns}`)
      ).rows[0];
      if (!changed) return;
      if (previous)
        await tx.execute(
          sql`UPDATE member_sessions SET revoked=now() WHERE id=${previous} AND user_id=${user.id}`,
        );
      return { ...changed, sid: await recordLogin(tx, changed, agent) };
    });
  return async (req: Request, res: Response, next: NextFunction, key: string) => {
    const fail = (status: number) => res.status(status).json({ message: '無法完成會員操作' });
    const grant = (user: Identity & { sid: string }) => {
      const { id, role, email, version } = user;
      const token = jwt.sign(
        { sub: id, role, email, version, sid: user.sid },
        { audience, algorithm: 'HS256', expiresIn: '12h' },
      );
      return res.json({ id, kind: role, token });
    };
    if (
      key.includes(' members/') &&
      (req.originalUrl !== req.path || (req.method === 'POST' && !req.is('application/json')))
    )
      return fail(400);
    // Share the password work limit across email and social reauthentication.
    async function social(member?: Identity & { sid: string }) {
      if (member?.passwordless || !['POST members/social/bind', 'POST members/social/unlink'].includes(key))
        return memberSocial(db, key, req, res, grant, member);
      if (running >= 4) return fail(429);
      running++;
      try {
        return await memberSocial(db, key, req, res, grant, member);
      } finally {
        running--;
      }
    }
    if (
      ['GET members/social/providers', 'POST members/social/start', 'POST members/social/finish'].includes(
        key,
      )
    )
      return social();
    if (['POST members/forgot', 'POST members/verify', 'POST members/reset'].includes(key))
      return recover(key, req, res);
    const appeal = key === 'POST members/appeal';
    if (appeal || key === 'POST members/login' || key === 'POST members/register') {
      const register = key === 'POST members/register';
      const entry = readEntry(req.body, register);
      if (!entry) return fail(400);
      const { email, role, password } = entry;
      if (
        running >= 4 ||
        !(await permitAttempt(db, register ? 'enroll' : 'signin', email, register ? 4 : 8)) ||
        running >= 4
      )
        return fail(429);
      running++;
      try {
        if (register) {
          const created = await registerMember(db, email, role, password);
          if (!created) return fail(409);
          if (mailReady())
            await issueMail(db, 'verify', created.email).catch(() =>
              console.warn('Member verification delivery unavailable'),
            );
          return grant({ ...created, sid: await recordLogin(db, created, req.headers['user-agent']) });
        }
        const user = (
          await db.execute<Identity & { digest: string; status: string }>(sql`
          SELECT ${columns},status,password_hash AS digest FROM users WHERE email=${email} AND password_hash IS NOT NULL AND ${eligible} AND status IN ('active','suspended')`)
        ).rows[0];
        dummy ??= hash(randomBytes(32).toString('hex'), 12);
        const match = await compare(password, user?.digest ?? (await dummy));
        if (!match || !user) return fail(401);
        if (user.status === 'suspended') {
          if (!appeal) return fail(423);
          await db.execute(sql`INSERT INTO member_cases(user_id,kind)
            SELECT id,'appeal' FROM users WHERE id=${user.id} AND status='suspended' AND ${eligible}
            ON CONFLICT DO NOTHING`);
          return res.status(202).json({ ok: true });
        }
        if (appeal) return fail(409);
        const result = await selectRole(user, role, req.headers['user-agent']);
        return result ? grant(result) : fail(401);
      } finally {
        running--;
      }
    }
    let claims: { sid: string; sub: string; role: Role; version: string; email: string };
    try {
      claims = jwt.verify(req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ?? '', {
        audience,
        algorithms: ['HS256'],
      });
    } catch {
      return fail(401);
    }
    if (typeof claims.sid !== 'string') return fail(401);
    const member = (
      await db.execute<Identity>(sql`
      SELECT ${columns} FROM users WHERE id=${claims.sub} AND email=${claims.email} AND role=${claims.role}
        AND role_selected_at=${claims.version}::timestamptz AND ${active} AND ${liveSession(claims.sid)}`)
    ).rows[0];
    if (!member) return fail(401);
    if (
      [
        'GET members/social/links',
        'POST members/social/contact',
        'POST members/social/recheck',
        'POST members/social/bind',
        'POST members/social/unlink',
        'POST members/social/finish-bind',
      ].includes(key)
    )
      return social({ ...member, sid: claims.sid });
    if (key === 'POST members/security') {
      const status = await protectAccount(db, member, claims.sid, req.body);
      return status === 200 ? res.json({ ok: true }) : fail(status);
    }
    if (key === 'POST members/logout') {
      await protectAccount(db, member, claims.sid, { action: 'logout', id: member.id });
      return res.json({ ok: true });
    }
    if (key === 'POST members/resend') {
      if (member.passwordless) return fail(403);
      if (req.body?.id !== member.id || Object.keys(req.body).length !== 1) return fail(400);
      if (!(await permitAttempt(db, 'resend', member.id, 3))) return fail(429);
      const result = await issueMail(db, 'verify', member.email);
      if (result === 'unavailable') return fail(503);
      if (result !== 'queued') return fail(429);
      return res.status(202).json({ ok: true });
    }
    if (key === 'GET members/account') {
      const row = (
        await db.execute(sql`
        SELECT u.id,CASE WHEN u.password_hash IS NULL AND NOT u.email_verified THEN '' ELSE u.email END AS email,
          u.password_hash IS NULL AS passwordless,u.email_verified AS "verified",u.display_name AS "displayName",u.role,
          p.region,p.age_range AS "ageRange",p.gender,p.occupation
        FROM users u JOIN respondent_profiles p ON p.user_id=u.id
        WHERE u.id=${member.id} AND u.role_selected_at=${member.version}::timestamptz`)
      ).rows[0];
      if (!row) return fail(401);
      return res.json({ ...row, mailReady: mailReady(), sessions: await devices(db, member, claims.sid) });
    }
    if (key === 'POST members/account') {
      if (req.body?.id !== member.id || Object.keys(req.body).length !== 2) return fail(400);
      const profile = parseDetails(req.body.details);
      if (!profile) return fail(400);
      const saved = await db.transaction(async (tx) => {
        const changed =
          await tx.execute(sql`UPDATE users SET display_name=${profile.displayName},updated_at=now()
          WHERE id=${member.id} AND role_selected_at=${member.version}::timestamptz AND ${active}
          RETURNING id`);
        if (!changed.rows.length) return false;
        const result = await tx.execute(sql`UPDATE respondent_profiles SET age_range=${profile.ageRange},
          gender=${profile.gender},occupation=${profile.occupation},
          district=CASE WHEN region IS DISTINCT FROM ${profile.region} THEN NULL ELSE district END,
          region=${profile.region},updated_at=now() WHERE user_id=${member.id} RETURNING user_id`);
        if (!result.rows.length) throw new Error('Missing member profile');
        return true;
      });
      return saved ? res.json({ ok: true }) : fail(401);
    }
    if (key === 'GET members/session') return res.json({ id: member.id, kind: member.role });
    if (key === 'POST members/switch') {
      if (!roleOK(req.body?.role) || Object.keys(req.body).length !== 1) return fail(400);
      const changed = await selectRole(member, req.body.role, req.headers['user-agent'], claims.sid);
      return changed ? grant(changed) : fail(401);
    }
    const hub = key === 'GET members/hub' || key === 'POST members/hub';
    const office = key === 'POST members/office';
    const enterprise =
      member.role === 'surveyor' && ['GET promotions/enterprise', 'POST promotions/enterprise'].includes(key);
    if (!hub && !office && !enterprise && !allowed(key, member.role) && !memberRoute(key, member.role))
      return fail(403);
    if (!member.verified && requiresVerified(key))
      return res.status(403).json({ code: 'VERIFY_EMAIL', message: '請先到個人資料完成信箱驗證。' });
    if (hub || office) {
      if (!services) return fail(503);
      const body = req.method === 'GET' ? { action: 'home' } : req.body;
      if (!body || typeof body.action !== 'string') return fail(400);
      try {
        return office
          ? await memberOffice(db, member, claims.sid, services, body, res)
          : await memberHub(db, member, services, body, res, claims.sid);
      } catch (err) {
        const status = (err as { getStatus?: () => number })?.getStatus?.();
        return fail(status && status >= 400 && status < 500 ? status : 503);
      }
    }
    // Keep earned coupons, ledger history and existing redemptions accessible.
    const flag = enterprise && req.method === 'POST' ? 'merchant' : featureFor(key);
    if (
      flag &&
      ((key.startsWith('POST mutual/') && !key.endsWith('/submit') && !key.endsWith('/rate')) ||
        enterprise) &&
      !(await featureFlags(db))[flag]
    )
      return fail(403);
    return next();
  };
}
