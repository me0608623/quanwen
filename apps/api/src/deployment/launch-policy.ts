export type Feature = 'mutual' | 'rewards' | 'merchant' | 'analysis';

// Keys are canonical `METHOD path`: upper-case method, one space, lowercase [a-z0-9-] segments, no leading slash.
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ID = `(?:${UUID})`;
const KEY = /^([A-Z]+) ([a-z0-9-]+(?:\/[a-z0-9-]+)*)$/;
const exact = (p: string) => new RegExp(`^${p}$`);
const MI = `mutual/${ID}`,
  PM = 'promotions/merchant';
const GET_ROUTES = ['mutual', 'mutual/pool-stats', 'mutual/my-stats', 'mutual/pool', MI, `${PM}/report`].map(
  exact,
);
const POST_ROUTES = [
  'surveys/import',
  'surveys/import/preview',
  'surveys/import/preview/google-forms',
  'surveys/import/preview/surveycake',
  'mutual/match-by-code',
  `${MI}/submit`,
  `mutual/re-enqueue/${ID}`,
  `${MI}/rate`,
  `${PM}/inspect`,
  `${PM}/redeem`,
].map(exact);
const INSIGHTS = exact(`surveys/${UUID}/insights`);

export function featureFor(key: string): Feature | null {
  const path = key.match(KEY)?.[2];
  if (!path) return null;
  if (path === 'mutual' || path.startsWith('mutual/')) return 'mutual';
  if (path.startsWith('promotions/merchant/') || path === 'wallet/coupons') return 'merchant';
  if (INSIGHTS.test(path)) return 'analysis';
  return path === 'wallet/transactions' ? 'rewards' : null;
}

export function memberRoute(key: string, role: string): boolean {
  const m = role === 'surveyor' ? key.match(KEY) : null;
  if (!m) return false;
  const table = m[1] === 'GET' ? GET_ROUTES : m[1] === 'POST' ? POST_ROUTES : [];
  return table.some((r) => r.test(m[2]!));
}

export function checkOffer(
  data: {
    type?: string;
    rewardMode?: string;
    externalUrl?: string | null;
    rewardPoints?: number;
    isBrandSurvey?: boolean;
    lotteryCoinAmount?: number | null;
    deadlineTier?: string;
  },
  enabled: (flag: Feature) => boolean,
): boolean {
  const points = data.rewardPoints;
  if (data.type !== 'standard' && data.type !== 'mutual') return false;
  if (
    data.rewardMode !== 'fixed' ||
    data.externalUrl ||
    data.lotteryCoinAmount ||
    data.deadlineTier === 'critical'
  )
    return false;
  if (typeof points !== 'number' || !Number.isInteger(points) || points < 0 || points > 1000) return false;
  if (data.type === 'mutual') return points === 0 && !data.isBrandSurvey && enabled('mutual');
  return (points === 0 || enabled('rewards')) && (!data.isBrandSurvey || enabled('merchant'));
}
