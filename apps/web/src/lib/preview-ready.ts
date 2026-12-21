// One readiness check per active preview tab. No JWT, location, form data or
// member cache here. Never re-send a pending mutation to wake the server.
export type Readiness = 'idle' | 'checking' | 'waking' | 'ready' | 'different' | 'unavailable';
const listeners = new Set<() => void>();
let state: Readiness = 'idle';
let validUntil = 0;
let pending: Promise<boolean> | undefined;
export const getReadiness = () => state;
export function watchReadiness(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function setState(next: Readiness, ttl = 0) {
  state = next;
  validUntil = Date.now() + ttl;
  listeners.forEach(fn => fn());
}
export const previewClient = () => typeof window !== 'undefined' &&
  process.env.NEXT_PUBLIC_API_URL === '/api/v1' && process.env.NEXT_PUBLIC_OAUTH_PREVIEW === '1';

async function probe() {
  setState('checking');
  const slow = window.setTimeout(() => setState('waking'), 1200);
  const deadline = Date.now() + 48000;
  try {
    for (let attempt = 0; attempt < 12 && Date.now() < deadline; attempt++) {
      try {
        const res = await fetch('/api/v1/preview-status', {
          cache: 'no-store', credentials: 'same-origin', redirect: 'error',
          signal: AbortSignal.timeout(Math.max(1, Math.min(8500, deadline - Date.now()))),
        });
        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          const info = await res.json();
          if (info.commit && info.webCommit) {
            setState(info.commit === info.webCommit ? 'ready' : 'different', info.commit === info.webCommit ? 300000 : 30000);
            return true;
          }
        }
        if (res.status >= 400 && res.status < 500) break;
      } catch { /* Transient gateway failure. Only the probe is retried. */ }
      if (!navigator.onLine || Date.now() >= deadline) break;
      setState('waking');
      await new Promise(resolve => window.setTimeout(resolve, Math.min(1000 * (attempt + 1), 4500, deadline - Date.now())));
    }
    setState('unavailable', 10000);
    return false;
  } finally {
    window.clearTimeout(slow);
  }
}
export function ensurePreview(force = false): Promise<boolean> {
  if (!previewClient() || !navigator.onLine) return Promise.resolve(true);
  if (pending) return pending;
  if (!force && Date.now() < validUntil) return Promise.resolve(state !== 'unavailable');
  pending = probe().finally(() => { pending = undefined; });
  return pending;
}
