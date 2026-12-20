import { expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { JwtService } from '@nestjs/jwt';
import { eq } from 'drizzle-orm';
import type { AppDb } from '../db';
import { users } from '../db/schema';
import { USERS_DDL } from '../test-helpers/pglite-ddl';
import { AuthService } from './auth.service';

it('consumes email and password links once, invalidates old links on email change and preserves a sign-in method', async () => {
  const client = new PGlite();
  try {
    await client.exec(USERS_DDL + `
      CREATE TABLE oauth_accounts (id UUID DEFAULT gen_random_uuid(), user_id UUID NOT NULL, provider TEXT);
    `);
    const db = drizzle(client);
    const auth = new AuthService(db as unknown as AppDb, new JwtService({secret: 'test-only'}),
      {sendVerificationEmail: async () => undefined} as never);
    const warning = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await expect(auth.login({ email: 'private@example.test', password: 'private-pass' })).rejects.toThrow('密碼錯誤');
      const logged = JSON.stringify(warning.mock.calls);
      expect(logged).toContain('emailHash=');
      expect(logged).not.toMatch(/private|ip=|ua=/);
    } finally {
      warning.mockRestore();
    }
    const expiry = new Date(Date.now() + 120000);
    const [u] = await db.insert(users).values({
      email: 'test@example.test', role: 'respondent', displayName: 'test',
      passwordHash: 'fixture', passwordResetToken: 'reset-test', passwordResetExpiresAt: expiry,
      emailVerificationToken: 'verify-test', emailVerificationExpiresAt: expiry,
    }).returning();
    const verify = await Promise.allSettled([auth.verifyEmail('verify-test'), auth.verifyEmail('verify-test')]);
    expect(verify.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const reset = await Promise.allSettled([
      auth.resetPassword('reset-test','ValidPass42'), auth.resetPassword('reset-test','ValidPass83'),
    ]);
    expect(reset.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    await db.update(users).set({
      passwordResetToken: 'old-reset', passwordResetExpiresAt: expiry, emailVerificationToken: 'old-verify',
      emailVerificationExpiresAt: expiry, passwordHash: null,
    }).where(eq(users.id, u.id));
    await auth.changeEmail(u.id, 'next@example.test');
    await expect(auth.verifyEmail('old-verify')).rejects.toThrow('失效');
    await expect(auth.resetPassword('old-reset', 'ValidPass42')).rejects.toThrow('失效');
    await client.query("insert into oauth_accounts(user_id, provider) values ($1, 'google'), ($1, 'line')", [u.id]);
    const unlink = await Promise.allSettled([auth.unbindProvider(u.id,'line'), auth.unbindProvider(u.id,'google')]);
    expect(unlink.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect((await client.query('select id from oauth_accounts')).rows).toHaveLength(1);
  } finally { await client.close(); }
});
