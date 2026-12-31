import { describe, expect, it } from 'vitest';
import { checkOffer, featureFor, memberRoute, type Feature } from './launch-policy';

const ID = '3f2a9c1e-7b4d-4e6a-9c10-5d8f2b1c9a7e';
const flags =
  (...on: Feature[]) =>
  (f: Feature) =>
    on.includes(f);
const OK = [
  'GET mutual',
  'GET mutual/pool-stats',
  'GET mutual/my-stats',
  'GET mutual/pool',
  `GET mutual/${ID}`,
  'POST surveys/import',
  'POST surveys/import/preview',
  'POST surveys/import/preview/google-forms',
  'POST surveys/import/preview/surveycake',
  'POST mutual/match-by-code',
  `POST mutual/${ID}/submit`,
  `POST mutual/re-enqueue/${ID}`,
  `POST mutual/${ID}/rate`,
  'GET promotions/merchant/report',
  'POST promotions/merchant/inspect',
  'POST promotions/merchant/redeem',
];
// Same path with the other verb: wrong everywhere, and a proof upload on the proof routes.
const SWAPPED = OK.map((k) => (k.startsWith('GET') ? 'POST' : 'GET') + k.slice(k.indexOf(' ')));
// No feature and no member route: partial, malformed, traversal, query, fragment, non-canonical id.
const OFF = [
  'mutual',
  'GET ',
  'get mutual',
  'GET  mutual',
  'GET MUTUAL',
  'GET /mutual',
  'GET mutual/',
  'GET mutual//pool',
  'GET mutual?x=1',
  'GET mutual#f',
  'GET mutual/../wallet/transactions',
  `GET mutual/{${ID}}`,
  `GET mutual/${ID.toUpperCase()}`,
  `POST mutual/re-enqueue/${ID.toUpperCase()}`,
  `GET mutual/${ID}/proof/a.jpg`,
  'GET wallet',
  'GET wallet/coupons/x',
  'GET surveys/x',
  'GET promotions/merchant',
  `GET surveys/${ID}`,
  `GET surveys/${ID}/insights/x`,
  'GET promotions/merchant/report/',
];
// Feature exists but not a surveyor route: other verb, extra or missing suffix, non-canonical id.
const OFF_ROUTE = [
  ...SWAPPED,
  `GET mutual/${ID}/proof/a`,
  `GET mutual/${ID}/proof/b`,
  `POST mutual/${ID}/proof`,
  'DELETE mutual',
  'PATCH mutual/pool',
  'HEAD promotions/merchant/report',
  'POST mutual/re-enqueue/abc',
  'GET wallet/coupons',
  'GET wallet/transactions',
  'GET mutual/pool-sta',
  'GET mutual/pool-stats/',
  'GET mutual/pool-stats/x',
  'GET mutual/pool-statsx',
  `GET mutual/${ID}x`,
  `GET mutual/${ID}/proof/a/b`,
  `GET mutual/${ID}/proof/c`,
  `GET mutual/${ID.replace(/-/g, '')}`,
  `GET mutual/${ID}0`,
  `GET mutual/${ID.slice(0, -1)}`,
];

describe('featureFor', () => {
  it('maps normalized METHOD path keys to their feature', () => {
    expect(
      [
        'GET mutual',
        'POST mutual/anything/else',
        'GET wallet/coupons',
        'GET promotions/merchant/report',
        `GET surveys/${ID}/insights`,
        'GET wallet/transactions',
      ].map(featureFor),
    ).toEqual(['mutual', 'mutual', 'merchant', 'merchant', 'analysis', 'rewards']);
  });
  it('returns null for unknown or non-canonical keys', () => {
    for (const k of OFF) expect(featureFor(k)).toBeNull();
  });
});

describe('memberRoute', () => {
  it('permits exactly the listed routes, and only for role surveyor', () => {
    for (const k of OK) {
      expect(memberRoute(k, 'surveyor')).toBe(true);
      for (const role of ['admin', 'merchant', 'member', 'Surveyor', 'surveyor ', '', 'surveyors'])
        expect(memberRoute(k, role)).toBe(false);
    }
  });
  it('never allows unknown paths, other verbs, proof uploads, traversal, queries or suffixes', () => {
    for (const k of [...OFF, ...OFF_ROUTE]) expect(memberRoute(k, 'surveyor')).toBe(false);
  });
});

describe('checkOffer', () => {
  const STD = { type: 'standard', rewardMode: 'fixed', rewardPoints: 50 };
  const MUT = { type: 'mutual', rewardMode: 'fixed', rewardPoints: 0 };
  const all = flags('mutual', 'rewards', 'merchant', 'analysis');
  it('standard: fixed integer 0..1000 points, positive needs rewards, brand needs merchant', () => {
    expect(checkOffer(STD, flags('rewards'))).toBe(true);
    expect(checkOffer(STD, flags('merchant', 'mutual'))).toBe(false);
    expect(checkOffer({ ...STD, rewardPoints: 0 }, flags())).toBe(true);
    expect(checkOffer({ ...STD, rewardPoints: 1000 }, flags('rewards'))).toBe(true);
    expect(checkOffer({ ...STD, isBrandSurvey: true }, flags('rewards', 'merchant'))).toBe(true);
    expect(checkOffer({ ...STD, isBrandSurvey: true }, flags('rewards'))).toBe(false);
  });
  it('mutual: needs its flag, no rewards, no merchant', () => {
    expect(checkOffer(MUT, flags('mutual'))).toBe(true);
    expect(checkOffer(MUT, flags('rewards', 'merchant'))).toBe(false);
    expect(checkOffer({ ...MUT, rewardPoints: 1 }, all)).toBe(false);
    expect(checkOffer({ ...MUT, isBrandSurvey: true }, all)).toBe(false);
  });
  it('rejects unknown kinds, closed modes and partial patches even with every flag on', () => {
    for (const d of [
      {},
      { type: 'standard' },
      { rewardMode: 'fixed', rewardPoints: 5 },
      { ...STD, rewardMode: undefined },
      { ...MUT, rewardPoints: undefined },
      ...['lottery', 'external', 'brand', '', 'STANDARD'].map((type) => ({ ...STD, type })),
      ...['lottery', 'cash', ''].map((rewardMode) => ({ ...STD, rewardMode })),
      { ...STD, externalUrl: 'https://x.test' },
      { ...STD, lotteryCoinAmount: 100 },
      { ...STD, deadlineTier: 'critical' },
      ...[1001, -1, 1.5, NaN, Infinity, '5', null].map(
        (rewardPoints) => ({ ...STD, rewardPoints }) as typeof STD,
      ),
    ])
      expect(checkOffer(d, all)).toBe(false);
    for (const d of [
      { ...STD, externalUrl: null },
      { ...STD, externalUrl: '' },
      { ...STD, lotteryCoinAmount: null },
      { ...STD, lotteryCoinAmount: 0 },
      { ...STD, deadlineTier: 'normal' },
    ])
      expect(checkOffer(d, flags('rewards'))).toBe(true);
  });
  it('consults only the flags that apply', () => {
    const asked = (d: Parameters<typeof checkOffer>[0]) => {
      const seen: Feature[] = [];
      checkOffer(d, (f) => {
        seen.push(f);
        return true;
      });
      return seen;
    };
    expect(asked(STD)).toEqual(['rewards']);
    expect(asked({ ...STD, rewardPoints: 0 })).toEqual([]);
    expect(asked({ ...STD, isBrandSurvey: true })).toEqual(['rewards', 'merchant']);
    expect(asked(MUT)).toEqual(['mutual']);
  });
});
