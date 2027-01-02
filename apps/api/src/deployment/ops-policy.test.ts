import { describe, expect, it } from 'vitest';
import { mayOperate, noticeText, percent } from './ops-policy';

const ACTIONS = [
  'overview',
  'lock',
  'closeTicket',
  'reply',
  'approveResponse',
  'denyResponse',
  'pauseSurvey',
  'suspend',
  'restore',
  'decline',
  'feature',
  'lookup',
  'recall',
  'screen',
  'grantCoins',
  'enterprise',
  'resolveAlert',
  'runCheck',
  'voucherVoid',
  'voucherSwitch',
  'voucherInventory',
  'voucherImport',
];
const MATRIX: [role: string, allowed: string[]][] = [
  ['support', ['overview', 'lock', 'closeTicket', 'reply']],
  [
    'reviewer',
    ['overview', 'lock', 'closeTicket', 'reply', 'approveResponse', 'denyResponse', 'pauseSurvey', 'screen'],
  ],
  ['owner', ACTIONS],
];
const JUNK = [
  undefined,
  null,
  0,
  1,
  NaN,
  true,
  false,
  {},
  [],
  ['owner'],
  new String('owner'),
  Symbol('owner'),
  { toString: () => 'owner' },
];

describe('mayOperate', () => {
  it.each(MATRIX)('grants %s exactly its own actions', (role, allowed) => {
    for (const action of ACTIONS) expect(mayOperate(role, action)).toBe(allowed.includes(action));
  });

  it('keeps tiers isolated', () => {
    expect(mayOperate('support', 'closeTicket')).toBe(true);
    expect(mayOperate('support', 'approveResponse')).toBe(false);
    expect(mayOperate('reviewer', 'pauseSurvey')).toBe(true);
    expect(mayOperate('reviewer', 'grantCoins')).toBe(false);
    expect(mayOperate('owner', 'enterprise')).toBe(true);
  });

  it.each([
    ['Owner', 'suspend'],
    ['owner', 'Suspend'],
    [' owner', 'suspend'],
    ['owner', 'suspend '],
    ['\u043ewner', 'suspend'],
    ['admin', 'suspend'],
    ['guest', 'overview'],
    ['owner', 'delete'],
    ['owner', ''],
    ['', 'overview'],
  ])('is false for non-exact %j / %j', (role, action) => {
    expect(mayOperate(role, action)).toBe(false);
  });

  it('is false for non-strings and inherited object keys', () => {
    for (const bad of JUNK) {
      expect(mayOperate(bad, 'suspend')).toBe(false);
      expect(mayOperate('owner', bad)).toBe(false);
    }
    for (const key of [
      '__proto__',
      'constructor',
      'prototype',
      'toString',
      'hasOwnProperty',
      'valueOf',
      'get',
      'has',
      'size',
    ]) {
      expect(mayOperate(key, key)).toBe(false);
      expect(mayOperate('owner', key)).toBe(false);
      expect(mayOperate(key, 'suspend')).toBe(false);
    }
  });
});

describe('noticeText', () => {
  it('trims, NFC-normalizes and returns ordinary text', () => {
    expect(noticeText('  hello  ')).toBe('hello');
    expect(noticeText('\u00a0 hi\u3000 ')).toBe('hi');
    expect(noticeText('e\u0301')).toBe('\u00e9');
    expect(noticeText('😀'.repeat(300))).toBe('😀'.repeat(300));
  });

  it('is null for non-strings and blank input', () => {
    for (const bad of JUNK) expect(noticeText(bad)).toBeNull();
    for (const blank of ['', ' ', '\u00a0', '\u3000', ' \u1680 ']) expect(noticeText(blank)).toBeNull();
  });

  it('caps at 300 code points, measured before NFC', () => {
    expect(noticeText('a'.repeat(300))).toHaveLength(300);
    expect(noticeText('a'.repeat(301))).toBeNull();
    expect(noticeText('😀'.repeat(301))).toBeNull();
    expect(noticeText('e\u0301'.repeat(300))).toBeNull();
  });

  it.each([
    'a\nb',
    'a\n',
    '\na',
    'a\rb',
    'a\r\nb',
    'a\tb',
    'a\u0000b',
    'a\u007fb',
    'a\u0085b',
    'a\u2028b',
    'a\u2029b',
    'a\u200bb',
    'a\u200cb',
    'a\u200db',
    'a\u00adb',
    'a\u2060b',
    '\ufeffa',
    'a\ufeff',
    'a\u200eb',
    'a\u200fb',
    'a\u202ab',
    '\u202ea',
    'a\u202eb',
    'a\u202cb',
    'a\u202db',
    'a\u202eeb',
    'a\u061cb',
    'a\u2066b',
    'a\u2067b',
    'a\u2068b',
    'a\u2069b',
    'a\ud800b',
    'a\udfffb',
  ])('rejects control/format/bidi character in %j', (text) => {
    expect(noticeText(text)).toBeNull();
  });

  it.each([
    'bob@example.com',
    'Bob.Smith+tag@sub.example.co.uk',
    'contact bob@example.com today',
    'bob@例e.com',
    'https://example.com/path?q=1',
    'http://localhost:3000/admin',
    'ftp://files.example.org',
    'HTTPS://EXAMPLE.COM',
    'www.example.net',
    'see t.me/bob',
    'line.me/ti/p/~bob',
    '請至 example.com 查詢',
    '0912345678',
    '0912-345-678',
    '0912 345 678',
    '09-1234 5678',
    '0912.345.678',
    '+886 912 345 678',
    '+886-9-1234-5678',
    '886912345678',
    '電話：0912-345678',
    '０９１２－３４５－６７８',
  ])('rejects contact info in %j', (text) => {
    expect(noticeText(text)).toBeNull();
  });

  it('keeps text that only resembles contact info', () => {
    for (const ok of [
      'Ask @bob in the group',
      'Order 20240912145608',
      '2024/09/12 14:30',
      '09 / 12 tickets',
      'e.g. v1.2.3 at 10.5%',
      'Tel 02-2939-7777',
    ]) {
      expect(noticeText(ok)).toBe(ok);
    }
  });
});

describe('percent', () => {
  it.each([
    [1, 3, 33.3],
    [5, 8, 62.5],
    [1, 16, 6.3], // 6.25 rounds up, not to even
    [1, 2000, 0.1], // 0.05 rounds up
    [1, 3000, 0],
    [0, 7, 0],
    [7, 7, 100],
    [2 ** 52, 2 ** 53 - 1, 50],
    [2 ** 47 + 1, 16 * (2 ** 47 + 1), 6.3], // exact half beyond float precision
  ])('%s / %s → %s', (n, d, expected) => {
    expect(percent(n, d)).toBe(expected);
  });

  it.each([
    [0, 0],
    [1, 0],
    [0, -1],
    [3, 2],
    [-1, 2],
    [0.5, 1],
    [1, 1.5],
    [NaN, 1],
    [1, NaN],
    [Infinity, Infinity],
    [2 ** 53, 2 ** 53],
    [1, 2 ** 53],
  ])('%s / %s → null', (n, d) => {
    expect(percent(n, d)).toBeNull();
  });

  it('hardens against runtime junk and negative zero', () => {
    expect(percent('1' as unknown as number, 2)).toBeNull();
    expect(percent(1n as unknown as number, 2)).toBeNull();
    expect(Object.is(percent(-0, 5), 0)).toBe(true);
  });
});
