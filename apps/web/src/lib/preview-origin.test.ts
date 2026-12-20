// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { middleware } from '../middleware';
import { previewNavigation, previewOrigin } from './preview-origin';

const host = 'quanwen-123456abc-409500476s-projects.vercel.app';
const deployment = 'https://' + host;

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'codex/repair-local-surveys');
  vi.stubEnv('VERCEL_URL', host);
});
afterEach(() => vi.unstubAllEnvs());

it('handles a direct preview visit before login routing and keeps links and survey filters', () => {
  for (const path of ['/', '/unfinished', '/tasks/24', '/auth/login', '/s/42?step=1&from=list']) {
    const response = middleware(new NextRequest(deployment + path));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(previewOrigin + path);
    expect(response.headers.get('cache-control')).toContain('no-store');
  }
  const link = previewNavigation(new Request(deployment + '/unfinished?x-vercel-protection-bypass=private&tab=1'));
  expect(link?.href).toBe(previewOrigin + '/unfinished?tab=1');
});

it('never redirects the stable host, a different branch, production, localhost or background requests', () => {
  for (const url of [previewOrigin, 'https://quanwen.vercel.app', 'http://localhost:3000',
    'https://quanwen-other-409500476s-projects.vercel.app']) {
    expect(previewNavigation(new Request(url + '/unfinished'))).toBeUndefined();
  }
  for (const path of ['/api/v1/tasks/drafts', '/_next/data/x', '/auth/callback', '/draft-reminders-sw.js',
    '/manifest.webmanifest', '/_vercel/insights']) {
    expect(previewNavigation(new Request(deployment + path))).toBeUndefined();
  }
  for (const init of [{ method: 'POST' }, { headers: new Headers({ rsc: '1' }) },
    { headers: new Headers({ 'sec-fetch-dest': 'serviceworker' }) }]) {
    expect(previewNavigation(new Request(deployment + '/unfinished', init))).toBeUndefined();
  }
  vi.stubEnv('VERCEL_ENV', 'production');
  expect(previewNavigation(new Request(deployment))).toBeUndefined();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'main');
  expect(previewNavigation(new Request(deployment))).toBeUndefined();
});
