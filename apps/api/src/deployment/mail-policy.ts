const MAX_HINT_SECONDS = 600;

/** Delay in seconds before retrying `attempt` (1-based) after `status`, or null when it must not be retried. */
export function retryDelay(attempt: number, status: number, hint?: string): number | null {
  const base = attempt === 1 ? 15 : attempt === 2 ? 60 : attempt === 3 ? 180 : undefined;
  const retryable =
    status === 0 ||
    status === 408 ||
    status === 429 ||
    (Number.isInteger(status) && status >= 500 && status < 600);
  if (base === undefined || !retryable) return null;
  if (status !== 429 || hint === undefined) return base;
  const seconds = Number(hint);
  if (hint === '' || /[^0-9]/.test(hint) || seconds > MAX_HINT_SECONDS) return null;
  return Math.max(base, seconds);
}

// Count rolling reservations before dispatch, including failed and outstanding sends.
type Purpose = 'verify' | 'reset';
export function mailBudget(day: number, month: number, kind: Purpose) {
  if (![day, month].every((n) => Number.isSafeInteger(n) && n >= 0)) return { allowed: false, level: 100 };
  const peak = Math.max(day, month / 30);
  const level = peak >= 100 ? 100 : peak >= 90 ? 90 : peak >= 70 ? 70 : 0;
  const allowed = kind === 'reset' ? day < 100 && month < 3000 : kind === 'verify' && day < 90 && month < 2900;
  return { allowed, level };
}
