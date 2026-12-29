const id = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const drafts = `editor-drafts/(?:new|${id})(?:/${id})?`;
// Keys an unverified member may send; every other key stays guarded.
const OPEN: [string, string[]][] = [
  [
    'GET',
    [
      'auth/me',
      'profile/me',
      'user/subscription',
      'user/usage',
      'notifications/unread-count',
      'tasks',
      'tasks/category-counts',
      'tasks/districts',
      `tasks/${id}`,
      'surveys',
      `surveys/${id}`,
      'wallet',
      'wallet/balance',
      'wallet/points',
    ],
  ],
  [
    'POST',
    [
      'tasks/recommendations',
      'tasks/visit',
      'tasks/drafts',
      `tasks/${id}/draft`,
      'surveys',
      'surveys/pricing-advice',
    ],
  ],
  ['PATCH', [`surveys/${id}`]],
  ['GET|POST', [drafts]],
];
const RULES = OPEN.flatMap(([methods, paths]) => paths.map((path) => new RegExp(`^(?:${methods}) ${path}$`)));

/** True when the "METHOD path" key must come from a verified member. */
export const requiresVerified = (key: string): boolean => !RULES.some((rule) => rule.test(key));

// Edge advertises Chrome too, so it has to be tested first; iOS and Android use their own tokens.
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/(?:Chrome|CriOS)\//, 'Chrome'],
  [/(?:Firefox|FxiOS)\//, 'Firefox'],
  [/Safari\//, 'Safari'],
];
const PLATFORMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];
const pick = (table: [RegExp, string][], ua: string, fallback: string): string =>
  table.find(([re]) => re.test(ua))?.[1] ?? fallback;

/** Privacy-safe "browser · device" label: reads at most 512 chars and never echoes the raw agent. */
export const deviceLabel = (agent: unknown): string => {
  const ua = typeof agent === 'string' ? agent.slice(0, 512) : '';
  return `${pick(BROWSERS, ua, '其他瀏覽器')} · ${pick(PLATFORMS, ua, '其他裝置')}`;
};
