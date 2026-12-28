import { retryAfterMs, wakeDelay } from "./wake-window";

const BASE_DELAY_MS = 5000;
const OVERFLOW_DELAY_MS = 720000;

function mimeEssence(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const semicolon = value.indexOf(";");
  const essence = (semicolon === -1 ? value : value.slice(0, semicolon)).trim().toLowerCase();
  return essence === "" ? null : essence;
}

function isWakePage(value: string | null): boolean {
  const essence = mimeEssence(value);
  return essence === "text/html" || essence === "application/xhtml+xml";
}

/**
 * Detects a Render response that must not be treated as a successful operation
 * and reports when the caller should retry. Pure: no state, no forwarded headers.
 */
export function upstreamWake(
  status: number,
  headers: Headers,
  now: number,
): { retryAt: number; limited: boolean } | null {
  const routing = headers.get("x-render-routing");
  const routed = status === 429 && routing !== null;

  if (!(status >= 500 || isWakePage(headers.get("content-type")) || routed)) {
    return null;
  }

  const limited = routed && routing === "hibernate-rate-limited";
  const hint = headers.get("retry-after");
  const delay = limited
    ? wakeDelay(1, hint, now, 0)
    : Math.max(BASE_DELAY_MS, retryAfterMs(hint, now) ?? 0);

  return { retryAt: now + (Number.isSafeInteger(now + delay) ? delay : OVERFLOW_DELAY_MS), limited };
}
