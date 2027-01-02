import { createHash, createPrivateKey, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from 'jose';

export const providers = ['google', 'line', 'apple'] as const;
export type Provider = typeof providers[number];

const endpoints = {
  google: ['https://accounts.google.com/o/oauth2/v2/auth', 'https://oauth2.googleapis.com/token'],
  line: ['https://access.line.me/oauth2/v2.1/authorize', 'https://api.line.me/oauth2/v2.1/token'],
  apple: ['https://appleid.apple.com/auth/authorize', 'https://appleid.apple.com/auth/token'],
} as const;
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));

function configured(value?: string): value is string {
  return !!value?.trim() && !/^(your[_-]|example|change[-_]?me|replace|<)/i.test(value.trim());
}

function appleKey() {
  return createPrivateKey((process.env.APPLE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'));
}

function clientId(provider: Provider) {
  return (provider === 'line' ? process.env.LINE_CHANNEL_ID : process.env[`${provider.toUpperCase()}_CLIENT_ID`]) ?? '';
}

function callback(provider: Provider) {
  return process.env[`${provider.toUpperCase()}_CALLBACK_URL`] ?? '';
}

// Only send authorization codes to an explicitly configured callback. A preview
// cannot borrow production credentials or redirect across Vercel deployments.
export function ready(provider: Provider, origin?: string): boolean {
  if (!configured(clientId(provider))) return false;
  try {
    const url = new URL(callback(provider));
    if (url.href !== `${url.origin}/api/v1/auth/${provider}/callback`) return false;
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:' && provider !== 'apple' && process.env.NODE_ENV !== 'production')) return false;
    if (process.env.QUANWEN_PREVIEW === '1' && (url.origin !== origin ||
        !/^https:\/\/quanwen-[a-z0-9-]+-409500476s-projects\.vercel\.app$/.test(origin))) return false;
    if (provider === 'apple') {
      return !local && [process.env.APPLE_KEY_ID, process.env.APPLE_TEAM_ID, process.env.APPLE_PRIVATE_KEY].every(configured)
        && appleKey().asymmetricKeyDetails?.namedCurve === 'prime256v1';
    }
    return configured(provider === 'line' ? process.env.LINE_CHANNEL_SECRET : process.env.GOOGLE_CLIENT_SECRET);
  } catch {
    return false;
  }
}

export const randomId = () => randomBytes(32).toString('hex');

export interface Authorization {
  provider: Provider;
  nonce: string;
  verifier: string;
}

export interface OAuthClient { id: string; secret: string; redirect: string }

export function authorizationUrl({ provider, nonce, verifier }: Authorization, state: string, client?: OAuthClient) {
  const defaultScope = provider === 'apple' ? 'name email' : provider === 'line' && process.env.LINE_REQUEST_EMAIL !== '1'
    ? 'openid profile' : 'openid profile email';
  const params = new URLSearchParams({
    client_id: client?.id ?? clientId(provider),
    redirect_uri: client?.redirect ?? callback(provider),
    response_type: 'code', state, nonce,
    scope: client ? (provider === 'google' ? 'openid email' : 'openid') : defaultScope,
  });
  if (provider === 'apple') {
    params.set('response_mode', 'form_post');
  } else {
    params.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
    params.set('code_challenge_method', 'S256');
    if (provider === 'google') params.set('prompt', 'select_account');
  }
  return `${endpoints[provider][0]}?${params}`;
}

async function clientSecret(provider: Provider) {
  if (provider === 'google') return process.env.GOOGLE_CLIENT_SECRET!;
  if (provider === 'line') return process.env.LINE_CHANNEL_SECRET!;
  return new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: process.env.APPLE_KEY_ID })
    .setIssuer(process.env.APPLE_TEAM_ID!).setSubject(clientId('apple')).setAudience('https://appleid.apple.com')
    .setIssuedAt().setExpirationTime('5m').sign(appleKey());
}

async function postForm(url: string, body: URLSearchParams): Promise<Record<string, unknown>> {
  const response = await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(10000), redirect: 'error' });
  if (!response.ok) throw new Error('Provider request failed');
  return response.json() as Promise<Record<string, unknown>>;
}

async function verifyIdToken(token: string, { provider, nonce }: Authorization, audience: string): Promise<JWTPayload> {
  if (provider === 'line') {
    // LINE verifies the signature, client and nonce on its own verification endpoint.
    const claims = await postForm('https://api.line.me/oauth2/v2.1/verify', new URLSearchParams({
      id_token: token, client_id: audience, nonce,
    }));
    if (claims.iss !== 'https://access.line.me' || claims.aud !== audience ||
        typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000) throw new Error('Invalid LINE claims');
    return claims;
  }
  const google = provider === 'google';
  const { payload } = await jwtVerify(token, google ? googleKeys : appleKeys, {
    audience, issuer: google ? ['accounts.google.com', 'https://accounts.google.com'] : 'https://appleid.apple.com',
    algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'nonce'],
  });
  return payload;
}

async function exchangeClaims(flow: Authorization, code: string, client?: OAuthClient) {
  const { provider } = flow;
  const form = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: client?.redirect ?? callback(provider),
    client_id: client?.id ?? clientId(provider), client_secret: client?.secret ?? await clientSecret(provider),
  });
  if (provider !== 'apple') form.set('code_verifier', flow.verifier);
  const tokens = await postForm(endpoints[provider][1], form);
  if (typeof tokens.id_token !== 'string') throw new Error('Missing ID token');
  const audience = client?.id ?? clientId(provider);
  const claims = await verifyIdToken(tokens.id_token, flow, audience);
  if (claims.nonce !== flow.nonce || typeof claims.sub !== 'string' || !claims.sub ||
      (claims.azp && claims.azp !== audience)) throw new Error('Invalid provider identity');
  return claims as JWTPayload & { sub: string };
}

// Member login only retains the subject. Never use email as a linking key.
export async function memberSubject(flow: Authorization, code: string, client: OAuthClient, tester?: string) {
  const { sub, email, email_verified, hd } = await exchangeClaims(flow, code, client);
  // Google basic scopes are exempt from the OAuth testing user list. Check
  // the signed claim before issuing a signup ticket, binding or logging in.
  if (flow.provider === 'google' && tester !== undefined) {
    if (!tester.trim() || typeof email !== 'string' || email.toLowerCase() !== tester.trim().toLowerCase() ||
        (email_verified !== true && email_verified !== 'true')) return null;
  }
  if (!sub.trim() || sub.length > 255) throw Error('Invalid subject');
  const address = flow.provider === 'google' && typeof email === 'string' &&
    (email_verified === true || email_verified === 'true') &&
    (email.toLowerCase().endsWith('@gmail.com') || (typeof hd === 'string' && !!hd.trim())) ? email : null;
  return { sub, address };
}

export async function exchangeIdentity(flow: Authorization, code: string, appleName?: string) {
  const { provider } = flow;
  const claims = await exchangeClaims(flow, code);
  const verified = provider === 'line' || claims.email_verified === true || claims.email_verified === 'true';
  if (provider === 'google' && (!verified || typeof claims.email !== 'string' || !claims.email.includes('@'))) {
    throw new Error('Google did not verify the account email');
  }
  const email = verified && typeof claims.email === 'string' && claims.email.includes('@')
    ? claims.email : `${provider}_${claims.sub}@${provider}.placeholder`;
  const name = provider === 'apple' ? appleName : claims.name;
  return {
    provider, providerAccountId: claims.sub, email,
    displayName: (typeof name === 'string' && name.trim() || '券問會員').slice(0, 50),
    avatarUrl: typeof claims.picture === 'string' && claims.picture.startsWith('https://') ? claims.picture : undefined,
  };
}
