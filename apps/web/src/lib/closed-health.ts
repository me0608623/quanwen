// Server-only. Coalesce demand on this worker without sharing a user's
// cancellation, invitation, request headers, cookies or response body.
type Health = { ready: boolean; retryAt: number; throttled?: boolean };
const checks = new Map<string, { pending?: Promise<Health>; last?: Health }>();

async function probe(base: string): Promise<Health> {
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
    if (throttled) delay = 60000;
    const hint = response.headers.get("retry-after");
    if (hint) {
      const ms = /^\d+$/.test(hint)
        ? Number(hint) * 1000
        : Date.parse(hint) - Date.now();
      if (Number.isFinite(ms)) delay = Math.max(delay, Math.min(ms, 300000));
    }
    await response.body?.cancel().catch(() => undefined);
  } catch {
    // Render may send an HTML startup screen or close a dormant connection.
  }
  return { ready: false, throttled, retryAt: Date.now() + delay };
}

export function checkClosedHealth(base: string): Promise<Health> {
  let entry = checks.get(base);
  if (!entry) {
    entry = {};
    checks.set(base, entry);
  }
  if (entry.last && Date.now() < entry.last.retryAt)
    return Promise.resolve(entry.last);
  const slot = entry;
  slot.pending ??= probe(base).then((result) => {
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
