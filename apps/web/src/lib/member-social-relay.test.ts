// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closedRelay } from './closed-relay';

const origin = 'https://quanwen.tw';
const base = origin + '/api/v1/members/social/';
const callback = origin + '/api/v1/auth/google/callback';
const state = 'a'.repeat(64),
  proof = 'b'.repeat(64),
  ticket = 'c'.repeat(64);
const cookie = '__Host-qw_social=login.google.' + proof + '.' + state;
const id = '52000000-0000-0000-0000-000000000001';
const redirectUrl =
  'https://accounts.google.com/o/oauth2/v2/auth?state=' +
  state +
  '&redirect_uri=' +
  encodeURIComponent(callback);
const fetcher = vi.fn();
const send = (path: string, session = '', from = origin) =>
  closedRelay(
    new Request(base + path, {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json', cookie: session },
      body: JSON.stringify({ provider: 'google', role: 'surveyor' }),
    }),
  );
const receive = (session = cookie, value = state) =>
  closedRelay(new Request(callback + '?state=' + value + '&code=once', { headers: { cookie: session } }));
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_CLOSED_BETA', '1');
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetcher.mockReset();
});
it('protects the flow cookie, only permits Google redirects and blocks stale callbacks', async () => {
  expect((await send('start', '', 'https://preview.example.org')).status).toBe(403);
  expect((await send('finish')).status).toBe(403);
  expect((await send('bind')).status).toBe(401);
  expect((await send('register')).status).toBe(401);
  expect((await receive('', state)).headers.get('location')).toContain('social=expired');
  expect((await receive(cookie, 'd'.repeat(64))).headers.get('set-cookie')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(
    Response.json({ proof, redirectUrl: redirectUrl.replace('accounts.google.com', 'example.org') }),
  );
  expect((await send('start')).status).toBe(503);
  fetcher.mockResolvedValueOnce(Response.json({ proof, redirectUrl }));
  const res = await send('start');
  expect(await res.json()).toEqual({ redirectUrl });
  for (const value of [cookie, 'HttpOnly', 'Secure', 'SameSite=lax', 'Max-Age=300'])
    expect(res.headers.get('set-cookie')).toContain(value);
});
it('uses a single server-side ticket and only returns the public account marker on registration', async () => {
  fetcher.mockResolvedValueOnce(Response.json({ ticket, kind: 'surveyor' }));
  const result = await receive();
  expect(result.status).toBe(303);
  expect(result.headers.get('location')).toBe(origin + '/auth/register?social=google&role=surveyor');
  expect(result.headers.get('set-cookie')).toContain('register.google.' + ticket);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    provider: 'google',
    state,
    code: 'once',
    proof,
  });
  fetcher.mockResolvedValueOnce(Response.json({ id, kind: 'surveyor', token: 'private-session' }));
  const done = await send('register', '__Host-qw_social=register.google.' + ticket);
  expect(JSON.parse(fetcher.mock.calls[1][1].body).proof).toBe(ticket);
  expect(await done.json()).toEqual({ id, kind: 'surveyor' });
  expect(done.headers.get('set-cookie')).toContain('__Host-qw_member=private-session');
  expect(done.headers.get('set-cookie')).toContain('HttpOnly');
});
it('retains survey navigation on login and only authenticates the binding callback with the current session', async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({ id, kind: 'respondent', token: 'secret' }, { headers: { 'x-qw-survey': id } }),
  );
  const success = await receive(cookie + '; __Host-qw_member=old');
  expect(success.headers.get('location')).toBe(origin + '/auth/login?social=success&survey=' + id);
  expect(fetcher.mock.calls[0][1].headers.has('authorization')).toBe(false);
  expect(success.headers.get('cache-control')).toContain('no-store');
  fetcher.mockResolvedValueOnce(Response.json({ linked: true }));
  const linked = await receive(cookie.replace('login.', 'bind.') + '; __Host-qw_member=current');
  expect(fetcher.mock.calls[1][0]).toMatch(/\/social\/finish-bind$/);
  expect(fetcher.mock.calls[1][1].headers.get('authorization')).toBe('Bearer current');
  expect(linked.headers.get('location')).toBe(origin + '/account?social=linked');
  expect(linked.headers.get('set-cookie')).not.toContain('qw_member=');
});
