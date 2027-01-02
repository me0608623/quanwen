import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { expect, it, vi } from 'vitest';
import type { AppDb } from '../db';
import { memberAccess } from './member-access';
import { drainOne } from './member-mail';
import { MEMBER_DDL } from './member-tables';

it('keeps social identity separate until verification, enforces one-use flows and binds only to the authorizing member session', async () => {
  const pg = new PGlite();
  const secret = randomUUID();
  const password = randomUUID(),
    email = 'social@example.com';
  vi.stubEnv('JWT_SECRET', secret);
  vi.stubEnv('QW_MEMBER_MAIL_KEY', 'synthetic');
  vi.stubEnv('QW_MEMBER_OAUTH_ORIGIN', 'https://quanwen.tw');
  vi.stubEnv('QW_MEMBER_LINE_CHANNEL_ID', '12345');
  vi.stubEnv('QW_MEMBER_LINE_CHANNEL_SECRET', '');
  vi.stubEnv('QW_MEMBER_GOOGLE_CLIENT_ID', '');
  const channel = '12345';
  let subject = 'mock-line-1',
    verification = '',
    actualChallenge = '';
  const network = vi.fn(async (url: string, init: RequestInit) => {
    if (url === 'https://api.resend.com/emails') {
      verification = JSON.parse(String(init.body)).text.split('#')[1].slice(0, 64);
      return Response.json({ id: 'sent' });
    }
    const form = init.body as URLSearchParams;
    if (url === 'https://api.line.me/oauth2/v2.1/token') {
      actualChallenge = createHash('sha256').update(form.get('code_verifier')!).digest('base64url');
      return Response.json({ id_token: form.get('code') });
    }
    if (url !== 'https://api.line.me/oauth2/v2.1/verify') throw Error('unexpected network');
    return Response.json({
      iss: 'https://access.line.me',
      aud: channel,
      exp: Date.now() / 1000 + 90,
      sub: subject,
      nonce: form.get('id_token') === 'bad' ? 'wrong' : form.get('nonce'),
      email,
      email_verified: true,
    });
  });
  vi.stubGlobal('fetch', network);
  try {
    await pg.exec(`
   CREATE TYPE user_status AS ENUM ('active','suspended');
   CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),email text UNIQUE,password_hash text,role text,
    display_name text,email_verified boolean,role_selected_at timestamptz,email_opt_out boolean,updated_at timestamptz,
    status user_status DEFAULT 'active',deleted_at timestamptz,email_verification_token text,email_verification_expires_at timestamptz,
    password_reset_token text,password_reset_expires_at timestamptz);
   CREATE TABLE beta_seats (user_id uuid);
   CREATE TABLE wallets (user_id uuid,cash_balance int);
   CREATE TABLE surveyor_profiles(user_id uuid,is_onboarding_done boolean,is_verified boolean);
   CREATE TABLE respondent_profiles(user_id uuid,is_onboarding_done boolean);
   ${MEMBER_DDL}
  `);
    const db = drizzle(pg) as unknown as AppDb;
    const access = memberAccess(db, new JwtService({ secret }), () => false);
    async function call(path: string, body?: object, token?: string, expected = 200) {
      const method = body ? 'POST' : 'GET';
      const req = {
        method,
        body,
        is: () => true,
        headers: { authorization: token ? 'Bearer ' + token : undefined },
      } as unknown as Request;
      let status = 200;
      type Data = {
        token: string;
        id: string;
        kind: string;
        redirectUrl: string;
        proof: string;
        ticket: string;
        providers: string[];
        links: unknown[];
      };
      let data!: Data;
      const res = {
        status(s: number) {
          status = s;
          return res;
        },
        json(value: Data) {
          data = value;
          return res;
        },
        setHeader: vi.fn(),
      } as unknown as Response;
      await access(req, res, vi.fn(), method + ' members/' + path);
      expect(status, path).toBe(expected);
      return data;
    }
    expect((await call('social/providers')).providers).toEqual([]);
    vi.stubEnv('QW_MEMBER_LINE_CHANNEL_SECRET', randomUUID());
    expect((await call('social/providers')).providers).toEqual(['line']);
    const provider = 'line',
      role = 'respondent';
    const start = async (token?: string, id?: string) => {
      const result = token
        ? await call('social/bind', { provider, id, password }, token)
        : await call('social/start', { provider, role, survey: randomUUID() });
      const q = new URL(result.redirectUrl).searchParams;
      expect(q.get('scope')).toBe('openid');
      expect(q.get('redirect_uri')).toBe('https://quanwen.tw/api/v1/auth/line/callback');
      expect(q.get('code_challenge_method')).toBe('S256');
      return {
        provider,
        state: q.get('state'),
        proof: result.proof,
        code: 'valid',
        challenge: q.get('code_challenge'),
      };
    };
    const expired = await start();
    await pg.exec("UPDATE member_oauth_flows SET expires=now()-interval '1 second'");
    await call('social/finish', expired, undefined, 401);
    const first = await start();
    await call('social/finish', { ...first, state: '0'.repeat(64) }, undefined, 401);
    await call('social/finish', { ...first, proof: '0'.repeat(64) }, undefined, 401);
    expect(network).not.toHaveBeenCalled();
    const { ticket } = await call('social/finish', first);
    expect(actualChallenge).toBe(first.challenge);
    await call('social/finish', first, undefined, 401);
    const registration = { provider, email, password, proof: ticket, consent: true };
    const account = await call('social/register', registration);
    expect(account.kind).toBe(role);
    await call('social/register', registration, undefined, 401);
    await call('social/finish', await start(), undefined, 403);
    await drainOne(db);
    await call('verify', { code: verification, password });
    await call('social/finish', { ...(await start()), code: 'bad' }, undefined, 401);
    const second = await call('social/finish', await start());
    expect(second.id).toBe(account.id);
    expect((await call('social/links', undefined, second.token)).links).toMatchObject([
      { provider, confirmed: true, lastLogin: expect.anything() },
    ]);
    subject = 'different-line-subject';
    const other = await call('social/finish', await start());
    expect(other.token).toBeUndefined();
    await call('social/register', { ...registration, proof: other.ticket }, undefined, 409);
    expect((await pg.query('SELECT cash_balance FROM wallets')).rows).toEqual([{ cash_balance: 0 }]);
    const auth = { id: account.id, provider, password };
    await call('social/unlink', { ...auth, password: randomUUID() }, second.token, 403);
    await call('social/unlink', auth, second.token);
    await call('social/links', undefined, account.token, 401);
    const bind = await start(second.token, account.id);
    await call('social/finish', bind, undefined, 401);
    await call('social/finish-bind', bind, second.token);
    const duplicate = await start(second.token, account.id);
    await call('social/finish-bind', duplicate, second.token, 409);
    await pg.exec("UPDATE users SET status='suspended'");
    await call('social/finish', await start(), undefined, 423);

    // Mailbox recovery alone must not activate the identity used before verification.
    subject = 'unconfirmed-line-subject';
    const pending = await call('social/finish', await start());
    const recoveryEmail = 'recovery@example.com';
    const pendingAccount = await call('social/register', {
      ...registration,
      email: recoveryEmail,
      proof: pending.ticket,
    });
    await drainOne(db);
    await call('forgot', { email: recoveryEmail }, undefined, 202);
    await drainOne(db);
    await call('reset', { code: verification, password: randomUUID() });
    await call('social/links', undefined, pendingAccount.token, 401);
    expect((await call('social/finish', await start())).ticket).toMatch(/^[a-f0-9]{64}$/);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 60000);
