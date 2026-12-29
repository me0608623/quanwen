import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { it, expect, vi } from 'vitest';
import type { AppDb } from '../db';
import { memberRecovery } from './member-recovery';
import { challengeDigest } from './member-challenge';
import { MEMBER_DDL } from './member-tables';
import { permitAttempt } from './member-security';
import { drainOne, issueMail } from './member-mail';

it('stores only scoped digests and rejects expired links without changing the account', async () => {
  const pg = new PGlite();
  const db = drizzle(pg) as unknown as AppDb;
  const codes: string[] = [];
  vi.stubEnv('JWT_SECRET', crypto.randomUUID());
  vi.stubEnv('QW_MEMBER_MAIL_KEY', 'testing');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      codes.push(JSON.parse(String(init.body)).text.split('#')[1].slice(0, 64));
      return Response.json({ id: 'sent' });
    }),
  );
  try {
    await pg.exec(`
      CREATE TABLE beta_seats(user_id uuid);
      CREATE TYPE user_status AS ENUM ('active','suspended');
      CREATE TABLE users(id uuid PRIMARY KEY,updated_at timestamptz,role_selected_at timestamptz default now(), email text, status user_status, role text, deleted_at timestamptz,
        email_verified boolean default false, password_hash text, email_verification_token text,
        email_verification_expires_at timestamptz, password_reset_token text, password_reset_expires_at timestamptz);
      INSERT INTO users(id,email,status,role,password_hash) VALUES (gen_random_uuid(),'test@example.com','active','respondent','unchanged');
      ${MEMBER_DDL}
      ${MEMBER_DDL}
    `);
    for (const kind of ['verify', 'reset'] as const) {
      expect(await issueMail(db, kind, 'test@example.com')).toBe('queued');
      expect(await drainOne(db)).toBe(true);
      expect(await issueMail(db, kind, 'test@example.com')).toBe('unchanged');
    }
    expect(codes).toHaveLength(2);
    const [verify, reset] = codes;
    const read = async () => (await db.execute(sql`SELECT * FROM users`)).rows[0];
    const data = await read();
    expect(data.email_verification_token).toEqual(challengeDigest('verify', verify));
    expect(data.password_reset_token).toEqual(challengeDigest('reset', reset));
    await pg.exec(
      "UPDATE users SET email_verification_expires_at=now(),password_reset_expires_at=now()-interval '1 second'",
    );
    const recover = memberRecovery(db, sql`status='active'`);
    for (const [action, code] of [
      ['verify', verify],
      ['reset', reset],
    ]) {
      const status = vi.fn().mockReturnValue({ json: vi.fn() });
      const req = { body: { code, password: crypto.randomUUID() } } as Request;
      await recover('POST members/' + action, req, { status } as unknown as Response);
      expect(status).toHaveBeenCalledWith(400);
    }
    expect(await read()).toMatchObject({ email_verified: false, password_hash: 'unchanged' });
    expect(await permitAttempt(db, 'test', 'addr', 1)).toBe(true);
    expect(await permitAttempt(drizzle(pg) as unknown as AppDb, 'test', 'addr', 1)).toBe(false);
    expect(await issueMail(db, 'reset', 'test@example.com')).toBe('queued');
    const deliveries: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        deliveries.push(new Headers(init.headers).get('idempotency-key')!);
        return deliveries.length === 1
          ? new Response(null, { status: 429, headers: { 'Retry-After': '50' } })
          : Response.json({ id: 'ok' });
      }),
    );
    await Promise.all([drainOne(db), drainOne(db)]);
    expect(deliveries).toHaveLength(1);
    const queued = (
      await pg.query<{ sealed: string; wait: boolean }>(
        "SELECT sealed,due-created>=interval '50 seconds' AS wait FROM member_mail WHERE state='queued'",
      )
    ).rows[0];
    expect(queued.wait).toBe(true);
    expect(queued.sealed).toMatch(/^v1:/);
    await pg.exec("UPDATE member_mail SET state='sending',lease=gen_random_uuid(),due=now() WHERE state='queued'");
    await drainOne(drizzle(pg) as unknown as AppDb);
    expect(deliveries).toEqual([deliveries[0], deliveries[0]]);
    expect((await pg.query('SELECT 1 FROM member_mail WHERE sealed IS NOT NULL')).rows).toHaveLength(0);
    const review = async (decision: string) =>
      (await pg.query<{ ok: boolean }>('SELECT review_member(id,$1) AS ok FROM users', [decision])).rows[0].ok;
    expect(await review('suspend')).toBe(true);
    expect(await review('restore')).toBe(false);
    await pg.exec("INSERT INTO member_cases(user_id,kind) SELECT id,'appeal' FROM users");
    expect(await review('restore')).toBe(true);
    expect(await review('restore')).toBe(false);
    expect((await read()).status).toBe('active');
    // Simulate two workers racing to reserve the final non-recovery slot.
    await pg.exec(`
      INSERT INTO users(id,email,status,role,password_hash) VALUES
        (gen_random_uuid(),'other@example.com','active','respondent','unchanged');
      INSERT INTO member_mail(digest,user_id,purpose,state,expires)
        SELECT 'prior-'||n,id,'verify','sent',now() FROM generate_series(1,86) n,users WHERE email='test@example.com';
    `);
    const results = await Promise.all(
      ['other', 'test'].map((name) => issueMail(db, 'verify', name + '@example.com')),
    );
    expect(results.sort()).toEqual(['queued', 'unavailable']);
    await pg.exec('UPDATE users SET email_verified=true WHERE email_verification_token IS NOT NULL');
    await drainOne(db);
    expect(deliveries).toHaveLength(2);
    expect(
      (await pg.query("SELECT 1 FROM member_mail WHERE state='obsolete' AND sealed IS NULL")).rows,
    ).toHaveLength(1);
    expect(await issueMail(db, 'reset', 'other@example.com')).toBe('queued');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 45000);
