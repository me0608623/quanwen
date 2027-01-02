import { randomUUID, createHmac } from 'node:crypto';
import { compare, hash } from 'bcryptjs';
import { sql, type SQL } from 'drizzle-orm';
import type { AppDb, DbExecutor } from '../db';
import { validPassphrase } from './member-challenge';
import { deviceLabel } from './member-policy';

export type Identity = {
  id: string;
  email: string;
  role: 'respondent' | 'surveyor';
  version: string;
  verified: boolean;
  passwordless?: boolean;
};
export const memberColumns = sql`id,email,role,password_hash IS NULL AS passwordless,email_verified AS verified,role_selected_at::text AS version`;
export const eligible = sql`deleted_at IS NULL AND (password_hash IS NOT NULL OR EXISTS
  (SELECT 1 FROM member_identities mi WHERE mi.user_id=users.id AND mi.confirmed_at IS NOT NULL)) AND role IN ('surveyor','respondent')
  AND NOT EXISTS (SELECT 1 FROM beta_seats b WHERE b.user_id=users.id)`;
export const activeMember = sql`status='active' AND ${eligible}`;

// The global bucket is acquired before the per-subject bucket. Both survive a restart.
// Keep raw addresses, challenge codes and network identifiers out of the counters.
export async function permitAttempt(db: AppDb, action: string, subject: string, max: number, total = 80) {
  const key = createHmac('sha256', process.env.JWT_SECRET!)
    .update(action + '\0' + subject)
    .digest('hex');
  const count = async (tx: DbExecutor, bucket: string, limit: number) => {
    const r = await tx.execute(sql`INSERT INTO member_limits(bucket,hits,until_at)
      VALUES(${bucket},1,now()+interval '1 minute')
      ON CONFLICT(bucket) DO UPDATE SET
        hits=CASE WHEN member_limits.until_at<=now() THEN 1 ELSE member_limits.hits+1 END,
        until_at=CASE WHEN member_limits.until_at<=now() THEN now()+interval '1 minute' ELSE member_limits.until_at END
      WHERE member_limits.until_at<=now() OR member_limits.hits<${limit} RETURNING hits`);
    return !!r.rows.length;
  };
  return db.transaction(async (tx) => (await count(tx, action, total)) && (await count(tx, key, max)));
}

export async function recordLogin(tx: DbExecutor, user: Identity, agent: unknown) {
  const sid = randomUUID(),
    device = deviceLabel(agent);
  await tx.execute(sql`INSERT INTO member_sessions (id,user_id,version,device,warning)
    SELECT ${sid},${user.id},${user.version}::timestamptz,${device},
      EXISTS(SELECT 1 FROM member_sessions WHERE user_id=${user.id})
      AND NOT EXISTS(SELECT 1 FROM member_sessions WHERE user_id=${user.id}
        AND device=${device} AND created>now()-interval '30 days')`);
  return sid;
}
export function liveSession(sid: string): SQL {
  return sql`EXISTS (SELECT 1 FROM member_sessions m WHERE m.user_id=users.id AND m.id=${sid}
    AND m.version=users.role_selected_at AND m.revoked IS NULL AND m.expires>now())`;
}
export async function devices(db: AppDb, member: Identity, sid: string) {
  return (
    await db.execute(sql`SELECT id,device,created,expires,id=${sid} AS "current",
    revoked IS NULL AND expires>now() AND version=${member.version}::timestamptz AS active,
    warning AND acknowledged IS NULL AS warning
    FROM member_sessions WHERE user_id=${member.id}
    ORDER BY (id=${sid}) DESC, (revoked IS NULL AND expires>now() AND version=${member.version}::timestamptz) DESC,
    created DESC LIMIT 30`)
  ).rows;
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export async function protectAccount(
  db: AppDb,
  member: Identity,
  sid: string,
  body: Record<string, unknown>,
) {
  if (!body || body.id !== member.id || typeof body.action !== 'string') return 400;
  const { action, target, password, nextPassword } = body;
  const n = Object.keys(body).length;
  if (action === 'logout' && n === 2) {
    await db.execute(sql`UPDATE member_sessions SET revoked=now() WHERE user_id=${member.id} AND id=${sid}`);
    return 200;
  }
  if (action === 'ack' && n === 3 && typeof target === 'string') {
    const ids = target.split(',');
    if (ids.length > 30 || !ids.every((id) => uuid.test(id))) return 400;
    await db.execute(sql`UPDATE member_sessions SET acknowledged=now() WHERE user_id=${member.id}
      AND warning AND acknowledged IS NULL AND id IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`,`,
      )})`);
    return 200;
  }
  if (action === 'revoke' && n === 3 && typeof target === 'string' && uuid.test(target) && sid !== target) {
    const r = await db.execute(sql`UPDATE member_sessions SET revoked=now() WHERE id=${target}
      AND user_id=${member.id} AND revoked IS NULL AND version=${member.version}::timestamptz RETURNING id`);
    return r.rows.length ? 200 : 409;
  }
  if (!['password', 'deactivate', 'logout-all'].includes(action)) return 400;
  const socialDeactivate = member.passwordless && action === 'deactivate';
  if (member.passwordless && action === 'password') return 403;
  if (
    action === 'logout-all' || socialDeactivate
      ? n !== 2
      : !validPassphrase(password) ||
        (action === 'password'
          ? n !== 4 || !validPassphrase(nextPassword) || password === nextPassword
          : n !== 3)
  )
    return 400;
  const match = sql`id=${member.id} AND role_selected_at=${member.version}::timestamptz
    AND ${activeMember} AND ${liveSession(sid)}`;
  let change = sql``;
  if (socialDeactivate) change = sql`status='suspended',`;
  else if (action !== 'logout-all') {
    if (!(await permitAttempt(db, 'reauth', member.id, 5))) return 429;
    const row = (
      await db.execute<{ digest: string }>(sql`SELECT password_hash AS digest FROM users WHERE ${match}`)
    ).rows[0];
    if (!row || !(await compare(password as string, row.digest))) return 403;
    change =
      action === 'password'
        ? sql`password_hash=${await hash(nextPassword as string, 12)},`
        : sql`status='suspended',`;
  }
  return db.transaction(async (tx) => {
    if (
      action === 'deactivate' &&
      !(await tx.execute(sql`SELECT id FROM users WHERE ${match} FOR UPDATE`)).rows.length
    )
      return 401;
    if (
      action === 'deactivate' &&
      (
        await tx.execute(sql`SELECT id FROM surveys WHERE surveyor_id=${member.id}
      AND status IN ('published','paused','pending_review') LIMIT 1`)
      ).rows.length
    )
      return 409;
    if (
      socialDeactivate &&
      !(
        await tx.execute(sql`DELETE FROM member_social_checks WHERE sid=${sid}
      AND expires>now() RETURNING sid`)
      ).rows.length
    )
      return 403;
    const result =
      await tx.execute(sql`UPDATE users SET ${change} role_selected_at=clock_timestamp(),updated_at=now(),
      password_reset_token=NULL,password_reset_expires_at=NULL,email_verification_token=NULL,email_verification_expires_at=NULL
      WHERE ${match} RETURNING id`);
    if (!result.rows.length) return 401;
    await tx.execute(
      sql`UPDATE member_sessions SET revoked=now() WHERE user_id=${member.id} AND revoked IS NULL`,
    );
    if (action === 'deactivate')
      await tx.execute(sql`INSERT INTO member_cases(user_id,kind) VALUES(${member.id},'self')`);
    return 200;
  });
}
