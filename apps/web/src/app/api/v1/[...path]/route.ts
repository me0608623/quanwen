import { closedRelay } from '@/lib/closed-relay';
import { isSurveyPreview, previewOrigin } from '@/lib/preview-origin';

// Only the protected repair preview can proxy to the isolated Render instance.
const origin = 'https://quanwen-api-survey-preview.onrender.com';
export const maxDuration = 120;
export const dynamic = 'force-dynamic';

async function forward(request: Request) {
  if (process.env.NEXT_PUBLIC_CLOSED_BETA === '1') return closedRelay(request);
  if (!isSurveyPreview()) {
    return new Response(null, { status: 404 });
  }
  const identity = request.headers.get('x-vercel-oidc-token');
  if (!identity) return Response.json({ message: '缺少預覽站身分驗證' }, { status: 503 });

  const { pathname, search, origin: webOrigin } = new URL(request.url);
  const target = pathname === '/api/v1/preview-status' ? '/preview-status' : pathname;
  const headers = new Headers({ 'x-quanwen-preview': identity, 'x-quanwen-origin':
    pathname === '/api/v1/tasks/drafts/reminders' ? previewOrigin : webOrigin });
  // The commit comes only from the branch deployment, never from a client header.
  const build = process.env.VERCEL_GIT_COMMIT_SHA;
  if (webOrigin === previewOrigin && build && /^[a-f0-9]{40}$/.test(build)) {
    headers.set('x-quanwen-web-commit', build);
  }
  for (const name of ['authorization', 'content-type', 'accept', 'x-anon-token', 'x-qw-position', 'accept-language']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const started = Date.now();
  const unavailable = () => Response.json({ message: '預覽服務連線中，請稍後重試。' }, {
    status: 503, headers: { 'cache-control': 'private, no-store', 'retry-after': '4' },
  });
  const upstream = await fetch(origin + target + search, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer(),
    cache: 'no-store',
    redirect: 'manual',
    ...(target === '/preview-status' && { signal: AbortSignal.timeout(8000) }),
  }).catch(() => null);
  // A sleeping host can respond with HTTP 200 and an HTML interstitial.
  // It must never enter a query cache or be interpreted as a receipt.
  if (!upstream || (upstream.status !== 303 && upstream.headers.get('content-type')?.includes('text/html'))) {
    await upstream?.body?.cancel().catch(() => undefined);
    return unavailable();
  }
  const output = new Headers({ 'cache-control': 'private, no-store' });
  output.set('server-timing', 'upstream;dur=' + (Date.now() - started));
  for (const name of ['content-type', 'content-disposition', 'retry-after']) {
    const value = upstream.headers.get(name);
    if (value) output.set(name, value);
  }
  if (target === '/preview-status' && request.method === 'GET' && upstream.ok) {
    const status = await upstream.json().catch(() => null);
    if (typeof status?.commit !== 'string') return unavailable();
    return Response.json({ ...status, webCommit: process.env.VERCEL_GIT_COMMIT_SHA,
      previewOrigin }, { headers: output });
  }
  // Only allow same-site handoff tickets and known errors on provider callbacks.
  // Other upstream Location and Set-Cookie headers remain private.
  if (upstream.status === 303 && /^\/api\/v1\/auth\/(google|line|apple)\/callback$/.test(pathname)) {
    const path = upstream.headers.get('location') ?? '';
    if (!/^\/(auth\/callback#ticket=[a-f0-9]{64}|(auth\/login|settings\/accounts)\?error=(cancelled|oauth_failed))$/.test(path)) {
      return new Response(null, { status: 502 });
    }
    output.set('location', path);
    output.set('referrer-policy', 'no-referrer');
    return new Response(null, { status: 303, headers: output });
  }
  return new Response(upstream.body, { status: upstream.status, headers: output });
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
