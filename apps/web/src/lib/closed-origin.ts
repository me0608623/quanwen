// Pinned Northflank origin, empty until a release pins one.
export const NORTHFLANK_PIN: string = '';

const FALLBACK_ORIGIN = 'https://quanwen-api.onrender.com';
// First label (prefix + slug) is capped at 63 chars; the optional region label too.
const PIN_PATTERN =
  /^https:\/\/api--quanwen-api--[a-z0-9](?:[a-z0-9-]{0,43}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)?\.code\.run$/;

export function closedOrigin(pin: string = NORTHFLANK_PIN): string {
  if (typeof pin !== 'string' || pin.length > 160) {
    throw new Error('invalid origin pin');
  }
  if (pin === '') {
    return FALLBACK_ORIGIN;
  }
  if (!PIN_PATTERN.test(pin)) {
    throw new Error('invalid origin pin');
  }
  return pin;
}
