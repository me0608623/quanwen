import { contactProof } from './member-challenge';
import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { activeMember, liveSession, memberColumns, permitAttempt, type Identity } from './member-security';
import { issueMail, mailReady } from './member-mail';

type Session = Identity & { sid: string };

export async function requestContact(db: AppDb, member: Session, email: string) {
  if (!mailReady()) return 503;
  if (
    !(await permitAttempt(db, 'add-contact', member.id, 2)) ||
    !(await permitAttempt(db, 'contact-destination', email, 2))
  )
    return 429;
  const status = await issueMail(db, 'verify', email, member);
  return status === 'queued' ? 202 : status === 'unavailable' ? 503 : 409;
}

export async function confirmContact(db: AppDb, member: Session, value: string) {
  const code = value.trim().toLowerCase();
  if (!/^[0-9a-f]{10}$/.test(code)) return 400;
  if (!(await permitAttempt(db, 'confirm-contact', member.id, 6))) return 429;
  try {
    return await db.transaction(async (tx) => {
      const row = (
        await tx.execute<{ destination: string; matches: boolean }>(sql`
        UPDATE member_contacts SET attempts=attempts+1
        WHERE user_id=${member.id} AND expires>now() AND attempts<5
        RETURNING destination, proof=${contactProof(member.id, code)} AS matches`)
      ).rows[0];
      if (!row?.matches) return 400;
      const saved = (
        await tx.execute<Identity>(sql`
        UPDATE users SET email=${row.destination},email_verified=true,updated_at=now()
        WHERE id=${member.id} AND password_hash IS NULL AND NOT email_verified
        AND ${activeMember} AND ${liveSession(member.sid)} RETURNING ${memberColumns}`)
      ).rows[0];
      if (!saved) return 401;
      await tx.execute(sql`DELETE FROM member_contacts WHERE user_id=${member.id}`);
      // Tokens include the original email. Only the current device receives a fresh one.
      await tx.execute(sql`UPDATE member_sessions SET revoked=now() WHERE user_id=${member.id}
        AND id<>${member.sid} AND revoked IS NULL`);
      await tx.execute(sql`DELETE FROM member_social_checks WHERE sid=${member.sid}`);
      return { ...saved, sid: member.sid };
    });
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    if ((e.code ?? e.cause?.code) === '23505') return 409;
    throw error;
  }
}
