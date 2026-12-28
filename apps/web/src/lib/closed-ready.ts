// Browser only. There is no timer keeping the service awake while idle.
// A single foreground visit or action can wait across multiple short checks.
import { connectionPause } from "./connection-pause";
import { rememberRetry, sharedRetry } from "./shared-retry";
import { NORTHFLANK_PIN } from "./closed-origin";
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
// A connectivity loss aborts the in-flight check. That promise still settles
// for the callers that already joined it, but once the browser is back online
// the next caller must start a new check instead of joining the doomed one.
let stale = false;
let activeLifecycle: AbortController | undefined;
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

// A first-party browser visit can start the free service even when Render
// throttles shared serverless traffic. Never send visit data or credentials.
// The same-origin relay still has to confirm that it can reach the API.
let lastVisit = -Infinity;
let visiting = false;

function visit(deadline: number, signal: AbortSignal): void {
  // Never block: the browser health visit is fire-and-forget and never
  // gates the same-origin relay probe.
  if (NORTHFLANK_PIN || visiting) return;
  if (
    !["https://quanwen.tw", "https://beta.quanwen.tw"].includes(
      location.origin,
    ) ||
    document.visibilityState !== "visible" ||
    Date.now() - lastVisit < 60000
  )
    return;
  // Best-effort shared cooldown for reloads and other tabs. This timestamp
  // cannot mark the API ready or prevent an independent same-origin check.
  const now = Date.now();
  try {
    const key = "qw.health.lastVisit";
    const elapsed = now - Number(localStorage.getItem(key));
    if (elapsed >= 0 && elapsed < 60000) return;
    localStorage.setItem(key, String(now));
  } catch {
    // Storage can be disabled. The per-tab guard still applies.
  }
  lastVisit = now;
  visiting = true;
  void (async () => {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    const timeout = window.setTimeout(
      () => controller.abort(),
      Math.max(0, Math.min(65000, deadline - Date.now())),
    );
    try {
      await fetch("https://quanwen-api.onrender.com/health", {
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: controller.signal,
      });
    } catch {
      // A network filter or a provider error need not affect the relay.
    } finally {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      visiting = false;
    }
  })();
}

let cooldown = 0;

async function check(single: boolean) {
  const start = Date.now();
  if (nextCheck <= start) nextCheck = 0;
  let deadline = start + 300000;
  const lifecycle = new AbortController();
  const signal = lifecycle.signal;
  const offlineListener = () => {
    if (activeLifecycle === lifecycle) stale = true;
    lifecycle.abort();
  };
  activeLifecycle = lifecycle;
  window.addEventListener("offline", offlineListener);
  update("checking");
  const timer = window.setTimeout(() => {
    if (activeLifecycle === lifecycle && state === "checking") update("waking");
  }, 1500);
  const slow = window.setTimeout(() => {
    if (activeLifecycle === lifecycle && state === "waking") update("slow");
  }, 60000);
  try {
    for (let i = 0; i < 28 && Date.now() < deadline && !signal.aborted; i++) {
      if (!navigator.onLine) break;
      // Another tab may have learned of a longer window while we waited.
      if (i > 0) {
        const shared = sharedRetry(Date.now());
        if (shared) {
          nextCheck = cooldown = Math.max(cooldown, shared);
          break;
        }
      }
      if (state === "limited") update("waking");
      if (i === 0 && !single) {
        visit(deadline, signal);
        if (!navigator.onLine || Date.now() >= deadline || signal.aborted)
          break;
      }
      let limited = false;
      let pause = Math.min(4000 + 2000 * i, 15000) + Math.random() * 750;
      const controller = new AbortController();
      const onLifecycleAbort = () => controller.abort();
      signal.addEventListener("abort", onLifecycleAbort, { once: true });
      // Anonymous relay can be held by the server for ~65s, so allow 72s, still capped by the deadline.
      const timeout = window.setTimeout(
        () => controller.abort(),
        Math.max(0, Math.min(72000, deadline - Date.now())),
      );
      try {
        const res = await fetch("/api/v1/beta/connection", {
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          signal: controller.signal,
        });
        // Only a fresh 204 marks readiness; never trust a stale probe.
        if (
          res.status === 204 &&
          activeLifecycle === lifecycle &&
          Date.now() < deadline &&
          navigator.onLine &&
          !signal.aborted
        ) {
          cooldown = nextCheck = 0;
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
          res.status === 429 ||
          ([202, 503].includes(res.status) &&
            res.headers.get("x-qw-wake") === "limited");
        if (limited) {
          // A routing cooldown can outlast a normal startup. Space requests out
          // even when multiple serverless workers see the same cold service.
          deadline = start + 720000;
          // Only a same-origin relay answering 202 with a canonical 1..59s
          // Retry-After may shorten the wait for a late visitor; every other
          // limited answer keeps the full cooldown.
          const retryAfter = res.headers.get("retry-after");
          const seconds =
            retryAfter !== null && /^[1-9]\d*$/.test(retryAfter)
              ? Number(retryAfter)
              : 0;
          let sameOrigin = false;
          if (typeof location !== "undefined" && res.url) {
            try {
              sameOrigin = new URL(res.url).origin === location.origin;
            } catch {
              sameOrigin = false;
            }
          }
          pause =
            res.status === 202 &&
            res.headers.get("x-qw-wake") === "limited" &&
            sameOrigin &&
            seconds >= 1 &&
            seconds <= 59
              ? Math.max(4000, seconds * 1000) + Math.random() * 3000
              : 60000 + Math.random() * 3000;
        }
        const hint = res.headers.get("retry-after");
        // Same-origin, anonymous relay instructions only. Never share session
        // data, a "ready" decision or a user-specific rate limit across tabs.
        if (
          limited &&
          res.status === 202 &&
          hint &&
          /^[1-9]\d*$/.test(hint) &&
          res.url === location.origin + "/api/v1/beta/connection" &&
          activeLifecycle === lifecycle &&
          !signal.aborted
        ) {
          const now = Date.now();
          const end = now + Number(hint) * 1000;
          if (Number.isSafeInteger(end)) {
            cooldown = Math.max(cooldown, end);
            rememberRetry(now, end);
          }
        }
        const paced = connectionPause(hint, pause, Date.now(), deadline);
        if (
          paced === null &&
          [202, 429, 503].includes(res.status) &&
          activeLifecycle === lifecycle &&
          !signal.aborted &&
          navigator.onLine
        ) {
          const now = Date.now();
          const retry = connectionPause(hint, 1, now, Number.MAX_SAFE_INTEGER);
          const cooldownFor =
            retry === null && hint !== null && /^\d+$/.test(hint)
              ? 720000
              : retry;
          if (cooldownFor !== null && cooldownFor > 1) {
            cooldown = now + cooldownFor;
            nextCheck = cooldown;
          }
        }
        if (paced === null) break;
        pause = paced;
      } catch {
        // Only this anonymous GET can be retried, never a user's write.
      } finally {
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", onLifecycleAbort);
      }
      if (!navigator.onLine || signal.aborted) break;
      if (single || (limited && i >= 2)) {
        nextCheck = cooldown = Date.now() + Math.ceil(pause);
        break;
      }
      if (Date.now() + pause >= deadline) break;
      if (limited) {
        nextCheck = Date.now() + pause;
        update("limited");
      } else if (state === "limited") update("waking");
      // Interruptible pause: wake early on lifecycle abort.
      await new Promise<void>((resolve) => {
        const finish = () => {
          window.clearTimeout(wake);
          signal.removeEventListener("abort", finish);
          resolve();
        };
        const wake = window.setTimeout(finish, pause);
        signal.addEventListener("abort", finish, { once: true });
      });
      if (signal.aborted) break;
    }
    if (activeLifecycle !== lifecycle) return false;
    const offline = !navigator.onLine || signal.aborted;
    update(offline ? "offline" : "unavailable", offline ? 0 : 10000);
    return false;
  } finally {
    window.clearTimeout(timer);
    window.clearTimeout(slow);
    lifecycle.abort();
    window.removeEventListener("offline", offlineListener);
    if (activeLifecycle === lifecycle) activeLifecycle = undefined;
  }
}

export function ensureClosedReady(force = false): Promise<boolean> {
  return requestCheck(force, false);
}

// A visitor can opt into a single status check. It never submits their action.
export function recheckClosedOnce(): Promise<boolean> {
  return requestCheck(true, true);
}

function requestCheck(force: boolean, single: boolean): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    process.env.NEXT_PUBLIC_CLOSED_BETA !== "1"
  )
    return Promise.resolve(true);
  if (pending && !stale) return pending;
  if (!navigator.onLine) {
    update("offline");
    return Promise.resolve(false);
  }
  const now = Date.now();
  const shared = sharedRetry(now);
  if (shared > cooldown) cooldown = shared;
  if (now < cooldown) {
    nextCheck = cooldown;
    update("unavailable");
    return Promise.resolve(false);
  }
  if (cooldown) {
    cooldown = 0;
    if (state === "unavailable") until = 0;
  }
  if (!stale && !force && Date.now() < until)
    return Promise.resolve(state === "ready");
  const current = check(single).finally(() => {
    if (pending === current) {
      pending = undefined;
      stale = false;
    }
  });
  pending = current;
  stale = false;
  return current;
}
