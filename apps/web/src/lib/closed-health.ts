// Server-only. Coalesce demand on this worker without sharing a user's
// cancellation, invitation, request headers, cookies or response body.
import { healthyBody } from "./health-body";
import { retryAfterMs, wakeDelay } from "./wake-window";

type Health = { ready: boolean; retryAt: number; throttled?: boolean };
const checks = new Map<string, { pending?: Promise<Health>; last?: Health; strikes: number }>();

// Media type essence only: case-insensitive, parameters after ";" ignored.
function isJsonMediaType(contentType: string | null): boolean {
  return contentType?.split(";")[0].trim().toLowerCase() === "application/json";
}

async function probe(base: string, strikes: number): Promise<Health> {
  let delay = 4000;
  let throttled = false;
  try {
    // Hold open across a typical cold start.
    const response = await fetch(base + "/health", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(65000),
    });
    if (
      response.status === 200 &&
      isJsonMediaType(response.headers.get("content-type")) &&
      await healthyBody(response)
    ) {
      return { ready: true, retryAt: Date.now() + 12000 };
    }
    throttled =
      response.status === 429 &&
      response.headers.get("x-render-routing") === "hibernate-rate-limited";
    const hint = response.headers.get("retry-after");
    if (throttled) delay = wakeDelay(strikes + 1, hint, Date.now(), 0);
    else if (hint) {
      const ms = retryAfterMs(hint, Date.now());
      if (ms !== null) delay = Math.max(delay, ms);
    }
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // Render may send an HTML startup screen or close a dormant connection.
  }
  // A delay too large to represent would cache the failure forever; use a
  // bounded 12 minute cooldown instead, never shortening a representable one.
  const now = Date.now();
  return {
    ready: false,
    throttled,
    retryAt: now + delay > Number.MAX_SAFE_INTEGER ? now + 720000 : now + delay,
  };
}

export function checkClosedHealth(base: string): Promise<Health> {
  let entry = checks.get(base);
  if (!entry) {
    entry = { strikes: 0 };
    checks.set(base, entry);
  }
  if (entry.last && Date.now() < entry.last.retryAt)
    return Promise.resolve(entry.last);
  const slot = entry;
  // A new visit long after the last retry window starts a fresh sequence.
  const strikes = slot.last && Date.now() - slot.last.retryAt < 300000 ? slot.strikes : 0;
  if (!slot.pending) {
    const run: Promise<Health> = probe(base, strikes).then((result) => {
      const current = slot.pending === run;
      if (current) slot.pending = undefined;
      // A confirmed throttle recorded while this probe was in flight wins
      // over its stale outcome; the longer retry window is never shortened.
      const throttle = currentClosedThrottle(base);
      if (throttle) {
        if (result.throttled && result.retryAt > throttle.retryAt) {
          slot.last = { ready: false, throttled: true, retryAt: result.retryAt };
          return slot.last;
        }
        return throttle;
      }
      // A probe superseded by a newer one must not clobber its replacement.
      if (!current) return { ready: false, retryAt: Date.now() };
      slot.strikes = result.throttled ? Math.min(3, strikes + 1) : 0;
      slot.last = result;
      return result;
    });
    slot.pending = run;
  }
  return slot.pending;
}

export function noteClosedThrottle(base: string, retryAt: number): void {
  const now = Date.now();
  // Only a confirmed future window in safe integer absolute milliseconds counts.
  if (!Number.isSafeInteger(retryAt) || retryAt <= now) return;
  let entry = checks.get(base);
  if (!entry) {
    entry = { strikes: 0 };
    checks.set(base, entry);
  }
  // Never shorten an active unavailable window; concurrent notices do not stack.
  const active =
    entry.last && !entry.last.ready && now < entry.last.retryAt
      ? entry.last.retryAt
      : 0;
  // A confirmed notice long after the previous window expired restarts strikes.
  const stale = !entry.last || now - entry.last.retryAt >= 300000;
  entry.last = { ready: false, throttled: true, retryAt: Math.max(retryAt, active) };
  entry.strikes = stale ? 1 : Math.max(entry.strikes, 1);
  entry.pending = undefined;
}

export function currentClosedThrottle(base: string): Health | undefined {
  const last = checks.get(base)?.last;
  if (last?.throttled && Date.now() < last.retryAt) return last;
  return undefined;
}

export function forgetClosedHealth(base: string) {
  const slot = checks.get(base);
  // Confirmed throttles stay cached until their retry window expires.
  if (slot?.last?.ready) slot.last = undefined;
}
