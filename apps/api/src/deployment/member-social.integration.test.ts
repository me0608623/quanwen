import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { expect, it, vi } from 'vitest';
import type { AppDb } from '../db';
import * as oauth from '../auth/oauth-providers';
import { memberAccess } from './member-access';
import { drainOne } from './member-mail';
import { MEMBER_DDL } from './member-tables';

it('creates a passwordless member once, verifies contact separately and requires a linked identity for account changes', async () => {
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
      verification = JSON.parse(String(init.body)).text.split('\n')[2];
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
        checked?: string;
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
    const start = async (token?: string, id?: string, consent = true, appeal = false) => {
      const result = token
        ? await call('social/recheck', { provider, id }, token)
        : await call('social/start', { provider, role, survey: randomUUID(), consent, appeal });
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
    const account = await call('social/finish', first);
    expect(actualChallenge).toBe(first.challenge);
    expect(account.kind).toBe(role);
    await call('social/finish', first, undefined, 401);
    await call('social/finish', { ...(await start()), code: 'bad' }, undefined, 401);
    const second = await call('social/finish', await start());
    expect(second.id).toBe(account.id);
    expect((await call('social/links', undefined, second.token)).links).toMatchObject([
      { provider, confirmed: true, lastLogin: expect.anything() },
    ]);
    expect(
      (
        await pg.query(
          'SELECT password_hash,email_verified,cash_balance FROM users JOIN wallets ON users.id=wallets.user_id JOIN surveyor_profiles USING(user_id) JOIN respondent_profiles USING(user_id)',
        )
      ).rows,
    ).toEqual([{ password_hash: null, email_verified: false, cash_balance: 0 }]);
    expect((await pg.query('SELECT email FROM users')).rows[0]).not.toEqual({ email });
    const auth = { id: account.id, provider };
    await call('social/unlink', auth, second.token, 403);
    await call('social/bind', auth, second.token, 403);
    subject = 'another-user';
    await call('social/finish', await start(undefined, undefined, false), undefined, 412);
    await call('social/finish-bind', await start(second.token, account.id), second.token, 409);
    subject = 'mock-line-1';
    const check = await start(second.token, account.id);
    await call('social/finish-bind', check, account.token, 401);
    await call('social/finish-bind', check, second.token);
    expect((await call('social/links', undefined, second.token)).checked).toBe('line');
    await call('social/unlink', auth, second.token, 403);
    expect((await call('social/links', undefined, account.token)).checked).toBeFalsy();
    await call('social/contact', { id: account.id, email }, second.token, 202);
    await drainOne(db);
    expect(verification).toMatch(/^[a-f0-9]{10}$/);
    await call(
      'social/contact',
      { id: account.id, code: '0000000000' === verification ? '1111111111' : '0000000000' },
      second.token,
      400,
    );
    const verified = await call('social/contact', { id: account.id, code: verification }, second.token);
    expect(verified.id).toBe(account.id);
    await call('social/contact', { id: account.id, code: verification }, verified.token, 403);
    expect((await pg.query('SELECT email,email_verified,password_hash FROM users')).rows).toEqual([
      { email, email_verified: true, password_hash: null },
    ]);
    await call('login', { email, password, role }, undefined, 401);
    await call('forgot', { email }, undefined, 202);
    const calls = network.mock.calls.length;
    await drainOne(db);
    expect(network.mock.calls).toHaveLength(calls);
    await pg.exec('CREATE TABLE surveys(id uuid,surveyor_id uuid,status text)');
    const deactivate = { action: 'deactivate', id: account.id };
    await call('security', deactivate, account.token, 401);
    await call('security', deactivate, verified.token, 403);
    await call('social/finish-bind', await start(verified.token, account.id), verified.token);
    await call('security', deactivate, verified.token);
    await call('social/links', undefined, verified.token, 401);
    await call('social/finish', await start(), undefined, 423);
    await call('social/finish', await start(undefined, undefined, false, true), undefined, 202);
    expect((await pg.query("SELECT review_member(id,'restore') AS restored FROM users")).rows).toEqual([
      { restored: true },
    ]);
    expect((await call('social/finish', await start())).id).toBe(account.id);
    vi.stubEnv('QW_MEMBER_GOOGLE_CLIENT_ID', randomUUID());
    vi.stubEnv('QW_MEMBER_GOOGLE_CLIENT_SECRET', randomUUID());
    // Use a verified Google identity whose address belongs to the LINE member.
    // Only a deliberate, authenticated bind may connect them.
    const google = async (address: string, status: number) => {
      const result = await call('social/start', { provider: 'google', role, consent: true });
      const state = new URL(result.redirectUrl).searchParams.get('state');
      vi.spyOn(oauth, 'memberSubject').mockResolvedValueOnce({ sub: 'google-id', address });
      return call(
        'social/finish',
        { provider: 'google', state, proof: result.proof, code: 'valid' },
        undefined,
        status,
      );
    };
    await google(email, 409);
    expect((await pg.query('SELECT user_id FROM wallets')).rows).toEqual([{ user_id: account.id }]);
    const gmail = 'test.account@gmail.com';
    const created = await google(gmail, 200);
    expect(created.id).not.toBe(account.id);
    expect((await google(gmail, 200)).id).toBe(created.id);
    expect(
      (await pg.query('SELECT password_hash,email_verified FROM users WHERE email=$1', [gmail])).rows,
    ).toEqual([{ password_hash: null, email_verified: true }]);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await pg.close();
  }
}, 60000);
