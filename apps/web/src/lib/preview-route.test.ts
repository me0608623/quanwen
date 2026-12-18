// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/v1/[...path]/route';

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
