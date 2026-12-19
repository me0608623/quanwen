import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authorizationUrl, exchangeIdentity, randomId, ready } from './oauth-providers';

const callback = 'https://api.example.test/api/v1/auth/line/callback';
const flow = { provider: 'line' as const, verifier: randomId(), nonce: randomId() };
const identity = {
  iss: 'https://access.line.me', aud: 'test-channel', sub: 'U1234', name: '測試帳號',
  nonce: flow.nonce, exp: Math.floor(Date.now() / 1000) + 3600,
};

beforeEach(() => {
  vi.stubEnv('QUANWEN_PREVIEW', '0');
  vi.stubEnv('LINE_CHANNEL_ID', 'test-channel');
  vi.stubEnv('LINE_CHANNEL_SECRET', 'test-only');
  vi.stubEnv('LINE_CALLBACK_URL', callback);
  vi.stubEnv('LINE_REQUEST_EMAIL', '0');
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it.each(['LINE_CHANNEL_ID', 'LINE_CHANNEL_SECRET', 'LINE_CALLBACK_URL'])('requires %s', name => {
  expect(ready('line')).toBe(true);
  vi.stubEnv(name, '');
  expect(ready('line')).toBe(false);
});

it.each(['http://api.example.test/api/v1/auth/line/callback', callback + '?redirect=test', callback + '#test',
  callback.replace('line', 'apple')])('disallows an invalid callback %s', url => {
  vi.stubEnv('LINE_CALLBACK_URL', url);
  expect(ready('line')).toBe(false);
});

it('sends the correct state and nonce, never the verifier or channel secret', () => {
  const state = randomId();
  const url = new URL(authorizationUrl(flow, state));
  expect(url.origin + url.pathname).toBe('https://access.line.me/oauth2/v2.1/authorize');
  expect(url.searchParams.get('state')).toBe(state);
  expect(url.searchParams.get('nonce')).toBe(flow.nonce);
  expect(url.searchParams.get('scope')).toBe('openid profile');
  expect(url.searchParams.get('code_challenge')).toHaveLength(43);
  expect(url.href).not.toContain(flow.verifier);
  expect(url.href).not.toContain('test-only');
  vi.stubEnv('LINE_REQUEST_EMAIL', '1');
  expect(new URL(authorizationUrl(flow, randomId())).searchParams.get('scope')).toContain('email');
});

function simulate(tokens: object, verified: object) {
  const send = vi.fn()
    .mockResolvedValueOnce(Response.json(tokens))
    .mockResolvedValueOnce(Response.json(verified));
  vi.stubGlobal('fetch', send);
  return send;
}

it('sends the verifier to the token endpoint and verifies the resulting ID token with LINE', async () => {
  const send = simulate({ id_token: 'test-id' }, { ...identity, email: 'account@example.test' });
  await expect(exchangeIdentity(flow, 'one-use')).resolves.toMatchObject({
    provider: 'line', email: 'account@example.test', providerAccountId: identity.sub, displayName: '測試帳號',
  });
  const [[tokenUrl, token], [verifyUrl, verify]] = send.mock.calls;
  expect(tokenUrl).toBe('https://api.line.me/oauth2/v2.1/token');
  expect(token.body.get('code_verifier')).toBe(flow.verifier);
  expect(token.body.get('redirect_uri')).toBe(callback);
  expect(verifyUrl).toBe('https://api.line.me/oauth2/v2.1/verify');
  expect(verify.body.get('nonce')).toBe(flow.nonce);
  expect(verify.body.get('client_id')).toBe(identity.aud);
});

it.each([{ iss: 'other' }, { aud: 'other' }, { sub: '' }, { exp: 0 }, { nonce: 'other' }])('rejects mismatched LINE identity %j', async bad => {
  simulate({ id_token: 'test-id' }, { ...identity, ...bad });
  await expect(exchangeIdentity(flow, 'one-use')).rejects.toThrow();
});

it('rejects a missing ID token rather than trusting unverified profile data', async () => {
  const send = simulate({}, identity);
  await expect(exchangeIdentity(flow, 'code')).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

it('stops if LINE rejects the exchange', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 400 })));
  await expect(exchangeIdentity(flow, 'code')).rejects.toThrow();
});
