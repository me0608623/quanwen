import { describe, expect, it } from 'vitest';
import { deviceLabel, requiresVerified } from './member-policy';

const ID = '3f2a9c1e-7b4d-4e5f-8a6b-9c0d1e2f3a4b';
const ALLOWED = [
  'GET auth/me',
  'GET profile/me',
  'GET user/subscription',
  'GET user/usage',
  'GET notifications/unread-count',
  'GET tasks',
  'GET tasks/category-counts',
  'GET tasks/districts',
  `GET tasks/${ID}`,
  'GET surveys',
  `GET surveys/${ID}`,
  'GET wallet',
  'GET wallet/balance',
  'GET wallet/points',
  'POST tasks/recommendations',
  'POST tasks/visit',
  'POST surveys',
  'POST surveys/pricing-advice',
  `PATCH surveys/${ID}`,
  'GET editor-drafts/new',
  `POST editor-drafts/${ID}`,
  `GET editor-drafts/new/${ID}`,
  `POST editor-drafts/${ID}/${ID}`,
];
const DENIED = [
  'POST surveys/publish',
  'POST surveys/submit',
  'GET surveys/export',
  'GET surveys/respondents',
  'GET wallet/transactions',
  'GET coupons',
  'GET tasks/unknown',
  'PATCH surveys',
  'POST editor-drafts',
  'PATCH editor-drafts/new',
  'DELETE auth/me',
  'GET unknown',
];
const MALFORMED = [
  'get auth/me',
  'GET  auth/me',
  'GET',
  '',
  'GET /auth/me',
  '/GET auth/me',
  'GET auth/me?x=1',
  'GET AUTH/ME',
  'GET Tasks',
  `GET tasks/${ID.toUpperCase()}`,
  `GET tasks/${ID.slice(1)}`,
  'GET tasks/../auth/me',
  'GET tasks/%2e%2e/auth/me',
  'GET auth/me\n',
  `PATCH surveys/${ID}\r\n`,
  'GET auth/me ',
];
const AGENTS: [string, string][] = [
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0',
    'Edge · Windows',
  ],
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Chrome · Windows',
  ],
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    'Safari · macOS',
  ],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0', 'Firefox · Linux'],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1',
    'Safari · iOS',
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1',
    'Chrome · iOS',
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/121.0 Mobile/15E148 Safari/605.1.15',
    'Firefox · iOS',
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/120.0.2210.126 Mobile/15E148 Safari/604.1',
    'Edge · iOS',
  ],
  [
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.2210.126',
    'Edge · Android',
  ],
  [
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    'Chrome · Android',
  ],
  ['Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0', 'Firefox · Android'],
];

describe('requiresVerified', () => {
  it.each(ALLOWED)('allows %s', (key) => expect(requiresVerified(key)).toBe(false));
  it.each([...DENIED, ...MALFORMED])('guards %j', (key) => expect(requiresVerified(key)).toBe(true));
});

describe('deviceLabel', () => {
  it.each(AGENTS)('labels %j', (ua, label) => expect(deviceLabel(ua)).toBe(label));
  it('never echoes the raw agent', () => {
    const label = deviceLabel(
      'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0 secret-user@example.com',
    );
    expect(label).toBe('Firefox · Linux');
    expect(label).not.toMatch(/secret|Mozilla|Gecko|rv:|x86_64/);
    for (const agent of ['', 'curl/8.5.0 secret-user@example.com', null, undefined, 42, {}, ['Chrome/120']])
      expect(deviceLabel(agent)).toBe('其他瀏覽器 · 其他裝置');
  });
  it('reads at most the first 512 characters', () => {
    expect(deviceLabel(`${'x'.repeat(504)} Windows Chrome/120`)).toBe('其他瀏覽器 · Windows');
    expect(deviceLabel(`${'x'.repeat(512)} Chrome/120 Windows`)).toBe('其他瀏覽器 · 其他裝置');
  });
});
