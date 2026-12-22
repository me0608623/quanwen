// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/forms/callback/route';
import { previewOrigin } from './preview-origin';

afterEach(() => {
  vi.unstubAllEnvs();
});
it('only hands off consent on the authorized preview and never redirects to an input URL', () => {
  const input = new Request(
    'https://test.invalid/api/forms/callback?code=test%2Bcode&state=state&next=https://other.invalid/',
  );
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  vi.stubEnv('VERCEL_ENV', 'production');
  expect(GET(input).status).toBe(404);
  vi.stubEnv('VERCEL_ENV', 'preview');
  const response = GET(input);
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe(
    previewOrigin + '/dashboard/external#code=test%2Bcode&state=state',
  );
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(GET(new Request(input.url + '&error=denied')).headers.get('location')).toBe(
    previewOrigin + '/dashboard/external#cancelled',
  );
});
