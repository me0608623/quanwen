import 'reflect-metadata';
import { generateKeyPairSync } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignJWT } from 'jose';
import { JwtService } from '@nestjs/jwt';
import type { Request, Response as ExpressResponse } from 'express';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { USERS_DDL, PROFILES_DDL } from '../test-helpers/pglite-ddl';
import { AuthService } from './auth.service';
import { OAuthController } from './oauth.controller';
import { memberSubject, providers, type Provider } from './oauth-providers';
import type { AppDb } from '../db';

const signing = generateKeyPairSync('rsa', { modulusLength: 2048 });
const apple = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
vi.mock('jose', async (load) => ({
  ...await load<typeof import('jose')>(),
  createRemoteJWKSet: () => async () => signing.publicKey,
}));

const client = new PGlite();
const jwt = new JwtService({ secret: 'unit-test-only' });
const auth = new AuthService(drizzle(client) as unknown as AppDb, jwt, {} as never);
const origin = 'https://quanwen-test-409500476s-projects.vercel.app';
const req = { get: () => origin } as unknown as Request;
let controller: OAuthController;
let location = '';
const res = {
  setHeader: vi.fn(),
  redirect(status: number, url: string) {
    expect(status).toBe(303);
    location = url;
  },
} as unknown as ExpressResponse;

beforeAll(async () => {
  await client.exec(USERS_DDL + PROFILES_DDL + `
    CREATE TABLE surveyor_profiles (
      id UUID DEFAULT gen_random_uuid(), user_id UUID NOT NULL UNIQUE REFERENCES users(id),
      institution_name TEXT, research_purpose TEXT, is_verified BOOLEAN DEFAULT FALSE,
      is_onboarding_done BOOLEAN DEFAULT FALSE, response_notif_mode TEXT, created_at TIMESTAMP, updated_at TIMESTAMP
    );
    CREATE TABLE oauth_accounts (
      id UUID DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES users(id), provider TEXT,
      provider_account_id TEXT, provider_email TEXT, provider_avatar_url TEXT,
      access_token TEXT, refresh_token TEXT, token_expires_at TIMESTAMP, created_at TIMESTAMP DEFAULT now()
    );
  `);
});
afterAll(() => client.close());
beforeEach(async () => {
  await client.exec('TRUNCATE users CASCADE');
  controller = new OAuthController(auth);
  vi.stubEnv('QUANWEN_PREVIEW', '1');
  for (const p of providers) {
    vi.stubEnv(p.toUpperCase() + '_CALLBACK_URL', `${origin}/api/v1/auth/${p}/callback`);
    vi.stubEnv(p === 'line' ? 'LINE_CHANNEL_ID' : p.toUpperCase() + '_CLIENT_ID', p + '-test');
  }
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-only');
  vi.stubEnv('LINE_CHANNEL_SECRET', 'test-only');
  vi.stubEnv('APPLE_KEY_ID', 'test');
  vi.stubEnv('APPLE_TEAM_ID', 'test');
  vi.stubEnv('APPLE_PRIVATE_KEY', apple.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function begin(p: Provider, bind?: Request) {
  const start = bind ? controller.bind(bind, { provider: p }) : controller.start(req, { provider: p });
  const url = new URL(start.redirectUrl);
  const state = url.searchParams.get('state')!;
  const nonce = url.searchParams.get('nonce')!;
  expect(url.searchParams.get('redirect_uri')).toBe(`${origin}/api/v1/auth/${p}/callback`);
  expect(start.redirectUrl).not.toContain(start.proof);
  expect(url.searchParams.get('response_type')).toBe('code');
  if (p === 'apple') expect(url.searchParams.get('response_mode')).toBe('form_post');
  else expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  return { state, nonce, proof: start.proof };
}

function callback(p: Provider, state: string, proof: string) {
  controller[p](req, res, { state, code: 'test-code', user: '{"name":{"firstName":"Test"}}' });
  expect(location).toMatch(/^\/auth\/callback#ticket=[0-9a-f]{64}$/);
  return { ticket: location.split('=')[1], proof };
}

function mockProvider(p: Provider, nonce: string, email?: string, verified = true) {
  const claims = { sub: 'account-' + p, nonce, email, email_verified: verified };
  const request = vi.fn(async (url: string, { body }: { body: URLSearchParams }) => {
    if (url === 'https://api.line.me/oauth2/v2.1/verify') {
      expect(body.get('id_token')).toBe('line-test-id');
      return Response.json({ ...claims, iss: 'https://access.line.me', aud: 'line-test', exp: Date.now() / 1000 + 100 });
    }
    expect(body.get('code')).toBe('test-code');
    expect(body.get('client_id')).toBe(p + '-test');
    if (p === 'line') return Response.json({ id_token: 'line-test-id' });
    const token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256' })
      .setIssuer(p === 'apple' ? 'https://appleid.apple.com' : 'https://accounts.google.com')
      .setAudience(p + '-test').setIssuedAt().setExpirationTime('2m').sign(signing.privateKey);
    return Response.json({ id_token: token });
  });
  vi.stubGlobal('fetch', request);
  return request;
}

describe('OAuth browser handoff with isolated accounts', () => {
  it('limits Google trial login and linking to the verified tester without changing the subject', async () => {
    const flow = { provider: 'google' as const, nonce: 'random', verifier: 'verifier' };
    const client = { id: 'google-test', secret: 'synthetic', redirect: 'https://example.org/callback' };
    const check = (tester?: string) => memberSubject(flow, 'test-code', client, tester);
    mockProvider('google', flow.nonce, 'tester@example.org');
    expect(await check('other@example.org')).toBeNull();
    expect(await check('')).toBeNull();
    expect(await check('Tester@example.org')).toEqual({sub:'account-google',address:null});
    mockProvider('google', flow.nonce, 'tester@example.org', false);
    expect(await check('tester@example.org')).toBeNull();
    expect(await check()).toEqual({sub:'account-google',address:null});
    mockProvider('google', flow.nonce, 'tester@gmail.com');
    expect(await check()).toEqual({sub:'account-google',address:'tester@gmail.com'});
  });

  it('only exposes configured providers on their exact preview host', () => {
    expect(controller.list(req)).toEqual({ providers });
    vi.stubEnv('GOOGLE_CLIENT_ID', 'your_google_client_id');
    vi.stubEnv('APPLE_PRIVATE_KEY', 'invalid');
    vi.stubEnv('LINE_CALLBACK_URL', 'https://example.org/api/v1/auth/line/callback');
    expect(controller.list(req)).toEqual({ providers: [] });
    expect(() => begin('line')).toThrow(/尚未開放/);
  });

  it.each(providers)('%s creates both profiles and reuses the correct account', async p => {
    let id = '';
    for (let i = 0; i < 2; i++) {
      const { state, proof, nonce } = begin(p);
      const ticket = callback(p, state, proof);
      mockProvider(p, nonce, p === 'line' ? undefined : 'test@example.org');
      const result = await controller.complete(req, ticket);
      if (!('user' in result) || !result.user) throw new Error('Expected login');
      expect(jwt.verify(result.token!).sub).toBe(result.user.id);
      expect(result.user.emailVerified).toBe(p !== 'line');
      if (i === 0) id = result.user.id;
      expect(result.user.id).toBe(id);
      await expect(controller.complete(req, ticket)).rejects.toThrow();
    }
    for (const table of ['users', 'respondent_profiles', 'surveyor_profiles', 'oauth_accounts']) {
      expect((await client.query(`SELECT id FROM ${table}`)).rows).toHaveLength(1);
    }
  });

  it.each(providers)('%s rejects wrong nonce', async p => {
    const { state, proof } = begin(p);
    mockProvider(p, 'wrong');
    await expect(controller.complete(req, callback(p, state, proof))).rejects.toThrow();
    expect((await client.query('SELECT id FROM users')).rows).toHaveLength(0);
  });

  it('rejects missing, cross-provider, repeated and expired states and other tabs', async () => {
    const { state, proof } = begin('line');
    controller.google(req, res, { state, code: 'test-code' });
    expect(location).toContain('oauth_failed');
    controller.line(req, res, { code: 'test-code' });
    expect(location).toContain('oauth_failed');
    const ticket = callback('line', state, proof);
    controller.line(req, res, { state, code: 'test-code' });
    expect(location).toContain('oauth_failed');
    const send = mockProvider('line', '');
    await expect(controller.complete(req, { ...ticket, proof: 'a'.repeat(64) })).rejects.toThrow();
    const later = begin('google');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 310000);
    controller.google(req, res, { state: later.state, code: 'test-code' });
    expect(location).toContain('oauth_failed');
    await expect(controller.complete(req, ticket)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('allows explicit linking by the same signed-in user only, never email auto-merge', async () => {
    await client.exec("INSERT INTO users(email,display_name,role) VALUES ('test@example.org','Existing','respondent')");
    const { rows } = await client.query<{id: string}>('SELECT id FROM users');
    const signed = { ...req, user: { id: rows[0].id } } as unknown as Request;
    const login = begin('google');
    mockProvider('google', login.nonce, 'test@example.org');
    await expect(controller.complete(req, callback('google', login.state, login.proof))).rejects.toThrow(/原登入方式/);
    const link = begin('google', signed);
    const ticket = callback('google', link.state, link.proof);
    mockProvider('google', link.nonce, 'test@example.org');
    await expect(controller.complete(req, ticket)).rejects.toThrow();
    await expect(controller.completeBind(signed, ticket)).resolves.toEqual({ bound: 'google' });
    expect((await auth.getLinkedProviders(rows[0].id))[0].provider).toBe('google');
  });

  it('cancels without account creation', () => {
    controller.apple(req, res, { state: begin('apple').state, error: 'user_cancelled_authorize' });
    expect(location).toBe('/auth/login?error=cancelled');
  });
});
