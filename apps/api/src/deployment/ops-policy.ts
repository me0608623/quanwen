// ops-policy.ts

const OWNER = new Set(['owner']);
const OWNER_OR_REVIEWER = new Set(['owner', 'reviewer']);
const ANY_ROLE = new Set(['owner', 'reviewer', 'support']);

/** action → roles allowed to run it; Map/Set lookups never touch Object.prototype. */
const POLICY = new Map<string, ReadonlySet<string>>([
  ['overview', ANY_ROLE],
  ['lock', ANY_ROLE],
  ['closeTicket', ANY_ROLE],
  ['reply', ANY_ROLE],
  ['approveResponse', OWNER_OR_REVIEWER],
  ['denyResponse', OWNER_OR_REVIEWER],
  ['pauseSurvey', OWNER_OR_REVIEWER],
  ['suspend', OWNER],
  ['restore', OWNER],
  ['decline', OWNER],
  ['feature', OWNER],
  ['lookup', OWNER],
  ['recall', OWNER],
  ['screen', OWNER_OR_REVIEWER],
  ['grantCoins', OWNER],
  ['enterprise', OWNER],
  ['resolveAlert', OWNER],
  ['runCheck', OWNER],
  ['voucherVoid', OWNER],
  ['voucherSwitch', OWNER],
  ['voucherInventory', OWNER],
  ['voucherImport', OWNER],
]);

/** Exact, case-sensitive role and action strings only; anything else is false. */
export function mayOperate(role: unknown, action: unknown): boolean {
  if (typeof role !== 'string' || typeof action !== 'string') return false;
  return POLICY.get(action)?.has(role) ?? false;
}

// Cc control (incl. \n, \t), Cf format (incl. bidi controls, ZWJ, BOM, soft hyphen),
// line/paragraph separators, and lone surrogates.
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
const EMAIL = /[^\s@]+@[^\s@]+/u;
// scheme://… or a bare hostname with an alphabetic TLD (covers www.…, t.me/…, line.me/…;
// fails closed, so file names like report.pdf are refused too).
const URL_LIKE = /(?:[a-z][a-z0-9+.-]*:\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,63})/i;
// 09xx-xxx-xxx / +886-9xx-xxx-xxx, digits optionally split by spaces, dashes or dots
const TW_MOBILE = /(?:^|[^\d])(?:\+?886|0)[\s\-.．－]*9(?:[\s\-.．－]*\d){8}(?!\d)/;
const foldDigits = (text: string) =>
  text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/** Trimmed NFC text of at most 300 code points, or null when it is blank, contains a
 *  control/format/bidi character anywhere, or carries an e-mail, URL or Taiwanese mobile. */
export function noticeText(value: unknown): string | null {
  // Checked before trimming so a stripped "\n" or BOM is still rejected.
  if (typeof value !== 'string' || FORBIDDEN.test(value)) return null;
  const text = value.trim();
  if (!text || [...text].length > 300) return null;
  const nfc = text.normalize('NFC');
  const scan = nfc.normalize('NFKC');
  if (EMAIL.test(scan) || URL_LIKE.test(scan) || TW_MOBILE.test(foldDigits(scan))) return null;
  return nfc;
}

/** n/d as a percentage with one decimal, rounded half up. Null unless both are safe
 *  non-negative integers with d > 0 and n ≤ d. */
export function percent(n: number, d: number): number | null {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || n < 0 || d <= 0 || n > d) return null;
  // tenths of a percent = n·1000/d; floor((2n·1000 + d) / 2d) is exact half-up for every safe integer.
  const N = BigInt(n);
  const D = BigInt(d);
  return Number((N * 2000n + D) / (D * 2n)) / 10;
}
