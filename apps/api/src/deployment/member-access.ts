import type { JwtService } from '@nestjs/jwt';
import type { Request, Response, NextFunction } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { compare, hash } from 'bcryptjs';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { memberEmail } from '../common/member-email';

import { validPassphrase } from './member-challenge';
import { issueMail, mailReady } from './member-mail';
import { memberRecovery } from './member-recovery';
import { parseDetails } from './member-details';

type Role = 'respondent' | 'surveyor';
type Identity = { id: string; email: string; role: Role; version: string };
const roleOK = (role: unknown): role is Role => role === 'respondent' || role === 'surveyor';
const audience = 'qw-members-v1';
const columns = sql`id,email,role,role_selected_at::text AS version`;
const active = sql`status='active' AND deleted_at IS NULL AND password_hash IS NOT NULL
  AND role IN ('surveyor','respondent') AND NOT EXISTS (SELECT 1 FROM beta_seats b WHERE b.user_id=users.id)`;

function readEntry(body: Record<string,unknown>, register: boolean) {
  if (!body || Object.keys(body).length !== (register ? 4 : 3) || (register && body.consent !== true)) return;
  const { password, role } = body;
  const email = memberEmail(body.email);
  if (!email || !roleOK(role) || !validPassphrase(password)) return;
  return { email, role, password };
}

async function registerMember(db: AppDb, email: string, role: Role, password: string) {
  const digest = await hash(password, 12);
  return db.transaction(async tx => {
    const member = (await tx.execute<Identity>(sql`
      INSERT INTO users(email,password_hash,role,display_name,email_verified,role_selected_at,email_opt_out)
      VALUES(${email},${digest},${role},'券問會員',false,now(),true)
      ON CONFLICT(email) DO NOTHING RETURNING ${columns}`)).rows[0];
    if (!member) return;
    await tx.execute(sql`INSERT INTO respondent_profiles(user_id,is_onboarding_done) VALUES(${member.id},true)`);
    await tx.execute(sql`INSERT INTO surveyor_profiles(user_id,is_onboarding_done,is_verified) VALUES(${member.id},true,false)`);
    await tx.execute(sql`INSERT INTO wallets(user_id,cash_balance) VALUES(${member.id},0)`);
    return member;
  });
}

export function memberAccess(db: AppDb, jwt: JwtService, allowed: (key:string,role:string)=>boolean) {
  const recover=memberRecovery(db,active);
  // Bound both bcrypt work and bucket count. Proxied IP headers are not identities.
  const attempts = new Map<string, number>();
  let reset = 0, total = 0, running = 0;
  let dummy: Promise<string> | undefined;
  const selectRole = async (user: Identity, role: Role) =>
    (await db.execute<Identity>(sql`UPDATE users SET role=${role},
      role_selected_at=CASE WHEN role=${role} THEN role_selected_at ELSE now() END,updated_at=now()
      WHERE id=${user.id} AND role_selected_at=${user.version}::timestamptz AND ${active}
      RETURNING ${columns}`)).rows[0];
  return async (req:Request, res:Response, next:NextFunction, key:string) => {
    const fail = (status:number) => res.status(status).json({ message: '無法完成會員操作' });
    const grant = (user: Identity) => {
      const { id, role, email, version } = user;
      const token = jwt.sign({ sub:id, role, email, version }, { audience, algorithm:'HS256', expiresIn:'12h' });
      return res.json({ id, kind:role, token });
    };
    if (key.includes(' members/') && (req.originalUrl !== req.path ||
      (req.method === 'POST' && !req.is('application/json')))) return fail(400);
    if (['POST members/forgot','POST members/verify','POST members/reset'].includes(key))
      return recover(key,req,res);
    if (key === 'POST members/login' || key === 'POST members/register') {
      const register = key === 'POST members/register';
      const entry = readEntry(req.body, register);
      if (!entry) return fail(400);
      const { email, role, password } = entry;
      if (Date.now() >= reset) { reset = Date.now()+60000; total = 0; attempts.clear(); }
      const bucket = createHash('sha256').update(email).digest('hex');
      const count = attempts.get(bucket) ?? 0;
      if (count >= 8 || total >= 80 || running >= 4) return fail(429);
      total++;
      attempts.set(bucket,count+1);
      running++;
      try {
        if (register) {
          const created = await registerMember(db, email, role, password);
          if (!created) return fail(409);
          if (mailReady()) void issueMail(db,'verify',created.email)
            .catch(()=>console.warn('Member verification delivery unavailable'));
          return grant(created);
        }
        const user = (await db.execute<Identity & { digest:string }>(sql`
          SELECT ${columns},password_hash AS digest FROM users WHERE email=${email} AND ${active}`)).rows[0];
        dummy ??= hash(randomBytes(32).toString('hex'),12);
        const match = await compare(password, user?.digest ?? await dummy);
        if (!match || !user) return fail(401);
        const result = await selectRole(user, role);
        return result ? grant(result) : fail(401);
      } finally { running--; }
    }
    let claims: { sub:string; role:Role; version:string; email:string };
    try {
      claims = jwt.verify(req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ?? '',
        { audience, algorithms:['HS256'] });
    } catch { return fail(401); }
    const member = (await db.execute<Identity>(sql`
      SELECT ${columns} FROM users WHERE id=${claims.sub} AND email=${claims.email} AND role=${claims.role}
        AND role_selected_at=${claims.version}::timestamptz AND ${active}`)).rows[0];
    if (!member) return fail(401);
    if (key === 'POST members/resend') {
      if (req.body?.id!==member.id || Object.keys(req.body).length!==1) return fail(400);
      if (Date.now() >= reset) { reset = Date.now()+60000; total = 0; attempts.clear(); }
      const sent=attempts.get(member.id) ?? 0;
      if (sent>=3 || total>=80) return fail(429);
      total++; attempts.set(member.id,sent+1);
      const result=await issueMail(db,'verify',member.email);
      if (result==='unavailable') return fail(503);
      if (result!=='sent') return fail(429);
      return res.status(202).json({ok:true});
    }
    if (key === 'GET members/account') {
      const row=(await db.execute(sql`
        SELECT u.id,u.email,u.email_verified AS "verified",u.display_name AS "displayName",u.role,
          p.region,p.age_range AS "ageRange",p.gender,p.occupation
        FROM users u JOIN respondent_profiles p ON p.user_id=u.id
        WHERE u.id=${member.id} AND u.role_selected_at=${member.version}::timestamptz`)).rows[0];
      if (!row) return fail(401);
      return res.json({...row, mailReady:mailReady()});
    }
    if (key === 'POST members/account') {
      if (req.body?.id!==member.id || Object.keys(req.body).length!==2) return fail(400);
      const profile=parseDetails(req.body.details);
      if (!profile) return fail(400);
      const saved=await db.transaction(async tx=>{
        const changed=await tx.execute(sql`UPDATE users SET display_name=${profile.displayName},updated_at=now()
          WHERE id=${member.id} AND role_selected_at=${member.version}::timestamptz AND ${active}
          RETURNING id`);
        if (!changed.rows.length) return false;
        const result=await tx.execute(sql`UPDATE respondent_profiles SET age_range=${profile.ageRange},
          gender=${profile.gender},occupation=${profile.occupation},
          district=CASE WHEN region IS DISTINCT FROM ${profile.region} THEN NULL ELSE district END,
          region=${profile.region},updated_at=now() WHERE user_id=${member.id} RETURNING user_id`);
        if (!result.rows.length) throw new Error('Missing member profile');
        return true;
      });
      return saved ? res.json({ok:true}) : fail(401);
    }
    if (key === 'GET members/session') return res.json({ id:member.id, kind:member.role });
    if (key === 'POST members/switch') {
      if (!roleOK(req.body?.role) || Object.keys(req.body).length !== 1) return fail(400);
      const changed = await selectRole(member, req.body.role);
      return changed ? grant(changed) : fail(401);
    }
    if (!allowed(key,member.role)) return fail(403);
    return next();
  };
}
