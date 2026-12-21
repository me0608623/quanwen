// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { previewOrigin } from './preview-origin';
import { GET, POST, PUT } from '../app/api/v1/[...path]/route';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('keeps preview requests isolated and never forwards browser cookies', async () => {
  const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
  vi.stubGlobal('fetch', send);
  const url = 'https://example.test/api/v1/tasks/test/submit';
  const req = new Request(url, { method: 'POST', headers: {
    cookie: 'private=1', 'x-vercel-oidc-token': 'test-identity', authorization: 'Bearer test',
  }, body: '{}' });
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  expect((await POST(req)).status).toBe(404);
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'main');
  expect((await POST(req)).status).toBe(404);
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  expect((await POST(new Request(url))).status).toBe(503);
  expect(send).not.toHaveBeenCalled();
  expect((await POST(req)).status).toBe(200);
  const [target, init] = send.mock.calls[0];
  expect(target).toBe('https://quanwen-api-survey-preview.onrender.com/api/v1/tasks/test/submit');
  const headers = new Headers(init.headers);
  expect(headers.has('cookie')).toBe(false);
  expect(headers.get('x-quanwen-preview')).toBe('test-identity');
  expect(headers.get('authorization')).toBe('Bearer test');
  expect(init.redirect).toBe('manual');
});

it('only forwards local handoffs on exact preview callback routes', async () => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  const origin = 'https://quanwen-test-409500476s-projects.vercel.app';
  const make = (path: string) => new Request(origin + '/api/v1/auth/' + path, {
    method: 'POST', headers: { 'x-vercel-oidc-token': 'test', 'x-quanwen-origin': 'https://untrusted.example' },
  });
  let location = '/auth/callback#ticket=' + 'a'.repeat(64);
  const send = vi.fn(async (_url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('x-quanwen-origin')).toBe(origin);
    return new Response(null, { status: 303, headers: { location, 'set-cookie': 'never=forward' } });
  });
  vi.stubGlobal('fetch', send);
  const result = await POST(make('apple/callback'));
  expect(result.headers.get('location')).toBe(location);
  expect(result.headers.has('set-cookie')).toBe(false);
  expect((await POST(make('login'))).headers.has('location')).toBe(false);
  location = '/auth/login?error=cancelled';
  expect((await POST(make('line/callback'))).headers.get('location')).toBe(location);
  location = 'https://example.org/redirect';
  expect((await POST(make('google/callback'))).status).toBe(502);
});

it('pins reminder links to the branch preview and reports both deployed versions', async () => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'web-build');
  const base = 'https://quanwen-abcdef123-409500476s-projects.vercel.app/api/v1/';
  const headers = { 'x-vercel-oidc-token': 'test', 'x-quanwen-origin': 'https://wrong.example' };
  const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ commit: 'api-build' }));
  vi.stubGlobal('fetch', send);
  await PUT(new Request(base + 'tasks/drafts/reminders', { method: 'PUT', headers, body: '{}' }));
  expect(new Headers(send.mock.calls[0][1].headers).get('x-quanwen-origin')).toBe(previewOrigin);
  const status = await GET(new Request(base + 'preview-status', { headers }));
  expect(await status.json()).toEqual({ commit: 'api-build', webCommit: 'web-build', previewOrigin });
});

it.each(['html', 'offline'])('never returns a false receipt or replays a write when the host is %s', async mode => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  const send = vi.fn(async () => {
    if (mode === 'offline') throw new TypeError('Network error');
    return new Response('<html>waking</html>', { headers: { 'content-type': 'text/html' } });
  });
  vi.stubGlobal('fetch', send);
  const response = await POST(new Request(previewOrigin + '/api/v1/tasks/example/submit', {
    method: 'POST', headers: { 'x-vercel-oidc-token': 'test' }, body: '{}',
  }));
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(send).toHaveBeenCalledOnce();
});

it('reports the actual branch build only for its fixed preview origin',async()=>{
  vi.stubEnv('VERCEL_ENV','preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF','codex/repair-local-surveys');
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA','a'.repeat(40));
  const send=vi.fn(async (_url:string,_init:RequestInit)=>Response.json({commit:'api'}));
  vi.stubGlobal('fetch',send);
  for(const base of [previewOrigin,'https://other.example']) {
    await GET(new Request(base+'/api/v1/preview-status',{headers:{
      'x-vercel-oidc-token':'identity','x-quanwen-web-commit':'b'.repeat(40),
    }}));
    expect(new Headers(send.mock.calls.at(-1)![1].headers).get('x-quanwen-web-commit'))
      .toBe(base===previewOrigin?'a'.repeat(40):null);
  }
});
