import { NextRequest, NextResponse } from 'next/server';
import { surveyRef } from './member-links';
import { readPublicJson } from './public-json-body';

const providers = ['google', 'line'];
const secret = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const destinations = {
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  line: 'https://access.line.me/oauth2/v2.1/authorize',
};
const roleOK = (role: unknown) => role === 'surveyor' || role === 'respondent';

export function sessionCookie(
  response: NextResponse,
  data: { token?: unknown; kind?: unknown; id?: unknown },
  local: boolean,
) {
  const { token, id, kind } = data;
  if (!surveyRef(id) || !roleOK(kind) || typeof token !== 'string' || !token || token.length > 3500)
    return false;
  const opts = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: !local, maxAge: 43200 };
  const prefix = local ? '' : '__Host-';
  response.cookies.set(prefix + 'qw_member', token, opts);
  response.cookies.set(prefix + 'qw_member_role', String(kind), opts);
  for (const name of [
    'qw_closed',
    'qw_kind',
    prefix + 'qw_guest_surveyor',
    prefix + 'qw_guest_respondent',
    prefix + 'qw_social',
  ]) {
    response.cookies.set(name, '', { ...opts, maxAge: 0 });
  }
  return true;
}

// Called only after closedRelay's same-origin check for all non-GET requests.
// Neither an OAuth proof nor an application bearer token enters browser JS.
export async function socialRelay(request: Request, base: string, local: boolean, headers: Headers) {
  const url = new URL(request.url);
  const host = request.headers.get('host');
  const origin = local && host && /^(localhost|127\.0\.0\.1):\d+$/.test(host) ? 'http://' + host : url.origin;
  const fail = (status: number) => NextResponse.json({ message: '登入未完成' }, { status, headers });
  const cookies = new NextRequest(request.url, { headers: request.headers }).cookies;
  const prefix = local ? '' : '__Host-';
  const name = prefix + 'qw_social';
  const session = cookies.get(prefix + 'qw_member')?.value;
  const [mode, platform, proof, expectedState] = (cookies.get(name)?.value ?? '').split('.');
  const options = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: !local };
  const back = (path: string, clear = true) => {
    const response = NextResponse.redirect(new URL(path, origin), { status: 303, headers });
    if (clear) response.cookies.set(name, '', { ...options, maxAge: 0 });
    return response;
  };
  const callback = url.pathname.match(/^\/api\/v1\/auth\/(google|line)\/callback$/);
  const action = url.pathname.slice('/api/v1/members/social/'.length);
  const fetchApi = async (operation: string, data?: object, authenticated = false) => {
    const send = new Headers({
      'content-type': 'application/json',
      'user-agent': (request.headers.get('user-agent') || 'unknown').slice(0, 512),
    });
    if (authenticated && session) send.set('authorization', 'Bearer ' + session);
    return fetch(base + '/api/v1/members/social/' + operation, {
      method: data ? 'POST' : 'GET',
      body: data ? JSON.stringify(data) : undefined,
      headers: send,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
    });
  };
  // A preview domain cannot start a login whose callback belongs to production.
  if (!local && origin !== 'https://quanwen.tw') return fail(403);
  try {
    if (callback) {
      const bind = mode === 'bind';
      const dest = bind ? '/account' : '/auth/login';
      const error = (reason: string) => back(dest + '?social=' + reason);
      if (
        request.method !== 'GET' ||
        !secret(proof) ||
        platform !== callback[1] ||
        (!bind && mode !== 'login')
      )
        return back('/auth/login?social=expired', false);
      const query = url.searchParams;
      const state = query.get('state'),
        code = query.get('code');
      // Ignore stale tabs without discarding the current browser's active flow.
      if (!secret(state) || query.getAll('state').length !== 1 || state !== expectedState)
        return back(dest + '?social=expired', false);
      if (query.has('error')) return error('cancelled');
      if (!code || code.length > 3000 || query.getAll('code').length !== 1 || (bind && !session))
        return error('expired');
      const upstream = await fetchApi(
        bind ? 'finish-bind' : 'finish',
        { provider: platform, proof, state, code },
        bind,
      );
      if (!upstream.ok)
        return error(
          upstream.status === 409
            ? 'conflict'
            : upstream.status === 403
              ? 'verify'
              : upstream.status === 423
                ? 'inactive&provider=' + platform
                : 'failed',
        );
      const data = await upstream.json();
      if (!bind && data.appealed === true) return back('/auth/login?social=appealed');
      if (bind && data.checked === true) return back('/account?social=checked');
      if (bind) return data.linked === true ? back('/account?social=linked') : error('failed');
      const survey = surveyRef(data.survey ?? upstream.headers.get('x-qw-survey'));
      const suffix = survey ? '&survey=' + survey : '';
      if (data.ticket) return error('expired');
      const response = back('/auth/login?social=success' + suffix);
      return sessionCookie(response, data, local) ? response : error('failed');
    }
    if (url.search) return fail(400);
    if (request.method === 'GET' && ['providers', 'links'].includes(action)) {
      if (action === 'links' && !session) return fail(401);
      const upstream = await fetchApi(action, undefined, action === 'links');
      if (!upstream.ok) return fail(upstream.status === 401 ? 401 : 503);
      const data = await upstream.json();
      const list = providers.filter((p) => Array.isArray(data.providers) && data.providers.includes(p));
      if (action === 'providers')
        return NextResponse.json({ providers: list, testing: data.testing === true }, { headers });
      const links = (Array.isArray(data.links) ? data.links : [])
        .filter((item: { provider: string }) => providers.includes(item?.provider))
        .map(
          ({
            provider,
            confirmed,
            linkedAt,
            lastLogin,
          }: {
            provider: string;
            confirmed: boolean;
            linkedAt: string;
            lastLogin: string | null;
          }) => ({ provider, confirmed, linkedAt, lastLogin }),
        );
      return NextResponse.json(
        {
          providers: list,
          testing: data.testing === true,
          checked: providers.includes(data.checked) ? data.checked : undefined,
          links,
        },
        { headers },
      );
    }
    if (request.method !== 'POST' || !['start', 'bind', 'unlink', 'recheck', 'contact'].includes(action))
      return fail(403);
    if (!/^application\/json(?:$|;)/i.test(request.headers.get('content-type') ?? '')) return fail(400);
    const payload = await readPublicJson(request);
    if (!payload) return fail(400);
    const body = payload.data as Record<string, unknown>;
    const provider = body.provider;
    if (action !== 'contact' && provider !== 'google' && provider !== 'line') return fail(400);
    const account = action !== 'start';
    if (account && !session) return fail(401);
    const upstream = await fetchApi(action, body, account);
    if (!upstream.ok)
      return fail([400, 401, 403, 409, 423, 429].includes(upstream.status) ? upstream.status : 503);
    const data = await upstream.json();
    if (action === 'contact') {
      if (upstream.status === 202) return NextResponse.json({ ok: true }, { status: 202, headers });
      const response = NextResponse.json({ ok: true }, { headers });
      return sessionCookie(response, data, local) ? response : fail(503);
    }
    if (action === 'unlink')
      return data.ok === true ? NextResponse.json({ ok: true }, { headers }) : fail(503);
    if (provider !== 'google' && provider !== 'line') return fail(400);
    const redirect = new URL(data.redirectUrl);
    const state = redirect.searchParams.get('state');
    if (
      !secret(data.proof) ||
      !secret(state) ||
      redirect.origin + redirect.pathname !== destinations[provider] ||
      redirect.username ||
      redirect.password ||
      redirect.searchParams.get('redirect_uri') !== origin + '/api/v1/auth/' + provider + '/callback'
    )
      return fail(503);
    const response = NextResponse.json({ redirectUrl: redirect.href }, { headers });
    response.cookies.set(
      name,
      (account ? 'bind' : 'login') + '.' + provider + '.' + data.proof + '.' + state,
      {
        ...options,
        maxAge: 300,
      },
    );
    return response;
  } catch {
    return callback ? back('/auth/login?social=failed') : fail(503);
  }
}
