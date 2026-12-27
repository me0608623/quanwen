// Server-only. Coalesce demand on this worker without sharing a user's
// cancellation, invitation, request headers, cookies or response body.
import { wakeDelay } from "./wake-window";

type Health = { ready: boolean; retryAt: number; throttled?: boolean };
const checks = new Map<string, { pending?: Promise<Health>; last?: Health; strikes: number }>();

async function probe(base: string, strikes: number): Promise<Health> {
  let delay = 4000;
  let throttled = false;
  try {
    const response = await fetch(base + "/health", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (
      response.ok &&
      response.headers.get("content-type")?.includes("application/json") &&
      (await response.json())?.status === "ok"
    ) {
      return { ready: true, retryAt: Date.now() + 12000 };
    }
    throttled =
      response.status === 429 &&
      response.headers.get("x-render-routing") === "hibernate-rate-limited";
    const hint = response.headers.get("retry-after");
    if (throttled) delay = wakeDelay(strikes + 1, hint, Date.now(), 0);
    else if (hint) {
      const ms = /^\d+$/.test(hint)
        ? Number(hint) * 1000
        : Date.parse(hint) - Date.now();
      if (Number.isFinite(ms)) delay = Math.max(delay, Math.min(ms, 300000));
    }
    await response.body?.cancel().catch(() => undefined);
  } catch {
    // Render may send an HTML startup screen or close a dormant connection.
  }
  return { ready: false, throttled, retryAt: Math.min(Number.MAX_SAFE_INTEGER, Date.now() + delay) };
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
  slot.pending ??= probe(base, strikes).then((result) => {
    slot.strikes = result.throttled ? Math.min(3, strikes + 1) : 0;
    slot.last = result;
    slot.pending = undefined;
    return result;
  });
  return slot.pending;
}

export function forgetClosedHealth(base: string) {
  const slot = checks.get(base);
  if (slot?.last?.ready) slot.last = undefined;
}
