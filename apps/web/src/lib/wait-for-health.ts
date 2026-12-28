type Probe = { ready: boolean; retryAt: number; throttled?: boolean };

// The probe may be shared by other requests. Cancel only this caller's
// subscription to its result. Never pass request data to a health check.
export async function waitForHealth(
  probe: () => Promise<Probe>,
  signal: AbortSignal,
): Promise<{ ready: boolean; retryAt?: number; throttled?: boolean }> {
  const unavailable = { ready: false } as const;
  if (signal.aborted) return unavailable;
  const deadline = Date.now() + 70000;
  let stop!: () => void;
  const cancelled = new Promise<null>((resolve) => {
    stop = () => resolve(null);
  });
  signal.addEventListener("abort", stop, { once: true });
  const timeout = setTimeout(stop, 70000);
  let pause: ReturnType<typeof setTimeout> | undefined;
  try {
    const gaps = [4000, 8000, 12000, 16000, 20000];
    for (let attempt = 0; attempt <= gaps.length; attempt++) {
      if (signal.aborted || Date.now() >= deadline) return unavailable;
      const health = await Promise.race([cancelled, probe()]);
      const now = Date.now();
      if (!health || signal.aborted || now >= deadline) return unavailable;
      const gap = gaps[attempt];
      if (health.ready || gap === undefined) return health;
      if (health.throttled) return health;
      const delay = Math.max(gap, health.retryAt - now);
      if (now + delay >= deadline) return health;
      const elapsed = new Promise<true>((resolve) => {
        pause = setTimeout(() => resolve(true), delay);
      });
      if (!(await Promise.race([cancelled, elapsed]))) return unavailable;
    }
  } catch {
    // A rejected check does not establish readiness.
  } finally {
    clearTimeout(timeout);
    clearTimeout(pause);
    signal.removeEventListener("abort", stop);
  }
  return unavailable;
}
