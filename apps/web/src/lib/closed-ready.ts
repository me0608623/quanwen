// Browser only. There is no timer keeping the service awake while idle.
// A single foreground visit or action can wait across multiple short checks.
type State =
  | "idle"
  | "checking"
  | "waking"
  | "slow"
  | "limited"
  | "ready"
  | "offline"
  | "unavailable";
let state: State = "idle";
let until = 0;
let nextCheck = 0;
export const closedRetryAt = () => nextCheck;
let pending: Promise<boolean> | undefined;
const listeners = new Set<() => void>();
export const closedState = () => state;
export function subscribeClosed(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function update(next: State, ttl = 0) {
  state = next;
  until = Date.now() + ttl;
  listeners.forEach((fn) => fn());
}
export function closedDisconnected() {
  if (!pending) update(navigator.onLine ? "unavailable" : "offline");
}

async function check() {
  const start = Date.now();
  let deadline = start + 300000;
  update("checking");
  const timer = window.setTimeout(() => {
    if (state === "checking") update("waking");
  }, 1500);
  const slow = window.setTimeout(() => {
    if (state === "waking") update("slow");
  }, 60000);
  try {
    for (let i = 0; i < 28 && Date.now() < deadline; i++) {
      if (!navigator.onLine) break;
      let limited = false;
      let pause = Math.min(4000 + 2000 * i, 15000) + Math.random() * 750;
      const controller = new AbortController();
      const timeout = window.setTimeout(
        () => controller.abort(),
        Math.min(16000, deadline - Date.now()),
      );
      try {
        const res = await fetch("/api/v1/beta/connection", {
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          signal: controller.signal,
        });
        if (res.status === 204 && Date.now() < deadline && navigator.onLine) {
          update("ready", 240000);
          return true;
        }
        if (
          res.status >= 400 &&
          res.status < 500 &&
          ![408, 429].includes(res.status)
        )
          break;
        limited =
          res.status === 202 && res.headers.get("x-qw-wake") === "limited";
        if (limited) {
          // A routing cooldown can outlast a normal startup. Space requests out
          // even when multiple serverless workers see the same cold service.
          deadline = start + 720000;
          pause = 60000 + Math.random() * 3000;
        }
        const hint = res.headers.get("retry-after");
        if (hint) {
          const delay = /^\d+$/.test(hint)
            ? Number(hint) * 1000
            : Date.parse(hint) - Date.now();
          if (Number.isFinite(delay)) pause = Math.max(pause, delay);
        }
      } catch {
        // Only this anonymous GET can be retried, never a user's write.
      } finally {
        window.clearTimeout(timeout);
      }
      if (!navigator.onLine || Date.now() + pause >= deadline) break;
      if (limited) {
        nextCheck = Date.now() + pause;
        update("limited");
      } else if (state === "limited") update("waking");
      await new Promise((resolve) => window.setTimeout(resolve, pause));
    }
    update(navigator.onLine ? "unavailable" : "offline", 10000);
    return false;
  } finally {
    window.clearTimeout(timer);
    window.clearTimeout(slow);
  }
}

export function ensureClosedReady(force = false): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    process.env.NEXT_PUBLIC_CLOSED_BETA !== "1"
  )
    return Promise.resolve(true);
  if (pending) return pending;
  if (!navigator.onLine) {
    update("offline");
    return Promise.resolve(false);
  }
  if (!force && Date.now() < until) return Promise.resolve(state === "ready");
  pending = check().finally(() => {
    pending = undefined;
  });
  return pending;
}
