// Shared anonymous relay cooldown deadline, persisted as canonical epoch ms.
const KEY = "qw.health.retryUntil";
const MAX_DELAY_MS = 720000;

function readStored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function validDeadline(raw: string | null, now: number): number {
  if (raw === null || !/^[1-9]\d*$/.test(raw)) return 0;
  const deadline = Number(raw);
  if (
    !Number.isSafeInteger(deadline) ||
    deadline <= now ||
    deadline > now + MAX_DELAY_MS
  )
    return 0;
  return deadline;
}

function isValidNow(now: number): boolean {
  return Number.isSafeInteger(now) && now >= 0;
}

export function sharedRetry(now: number): number {
  if (!isValidNow(now)) return 0;
  return validDeadline(readStored(), now);
}

export function rememberRetry(now: number, until: number): void {
  if (
    !isValidNow(now) ||
    !Number.isSafeInteger(until) ||
    until <= now ||
    until > now + MAX_DELAY_MS
  )
    return;
  if (validDeadline(readStored(), now) >= until) return;
  try {
    localStorage.setItem(KEY, String(until));
  } catch {
    /* storage denied */
  }
}
