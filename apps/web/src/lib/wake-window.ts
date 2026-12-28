/**
 * Contract: deterministic retry delay (ms) for an anonymous rate-limited probe.
 * - consecutive strikes 1 / 2 / 3+ => 60000 / 120000 / 240000
 * - invalid strikes default to 1; finite strikes are floored then clamped to 1..3
 * - adds floor(3000 * clamp(jitter, 0, 1)); nonfinite jitter adds 0
 * - never shorter than a valid Retry-After hint (trimmed integer seconds, or a
 *   canonical HTTP UTC date resolved against `now`); invalid or past hints are ignored
 * - huge hints saturate at Number.MAX_SAFE_INTEGER
 * - pure: no randomness, no IO, no environment access
 */
export function wakeDelay(strikes: number, hint: string | null, now: number, jitter: number): number {
  const MAX = Number.MAX_SAFE_INTEGER;
  let s = Number.isFinite(strikes) ? Math.floor(strikes) : 1;
  s = Math.min(3, Math.max(1, s));
  const base = s === 1 ? 60000 : s === 2 ? 120000 : 240000;
  const j = Number.isFinite(jitter) ? Math.min(1, Math.max(0, jitter)) : 0;
  let delay = base + Math.floor(3000 * j);
  const min = retryAfterMs(hint, now);
  if (min !== null && min > delay) delay = min;
  return Math.min(MAX, delay);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HTTP_DATE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

export function retryAfterMs(hint: string | null, now: number): number | null {
  if (typeof hint !== "string") return null;
  const t = hint.trim();
  if (/^\d+$/.test(t)) {
    const ms = Number(t) * 1000;
    return Number.isSafeInteger(ms) ? ms : Number.MAX_SAFE_INTEGER;
  }
  const m = HTTP_DATE.exec(t);
  if (!m) return null;
  const day = +m[1]!;
  const mon = MONTHS.indexOf(m[2]!);
  const year = +m[3]!;
  const hour = +m[4]!;
  const minute = +m[5]!;
  const second = +m[6]!;
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const at = Date.UTC(year, mon, day, hour, minute, second);
  const check = new Date(at);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== mon || check.getUTCDate() !== day) return null;
  if (check.toUTCString() !== t) return null;
  const delta = at - now;
  return delta > 0 ? delta : null;
}
