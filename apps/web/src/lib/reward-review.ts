// Random, short-lived and scoped to one rewarded survey. Never derive a
// browser fingerprint from hardware, IP, cookies or personal details.
export function rewardReviewId(surveyId: string, now = Date.now()): string | undefined {
  try {
    const key = 'qw:reward-review:' + surveyId;
    const saved = localStorage.getItem(key);
    const [until, id] = saved?.split('|') ?? [];
    if (Number(until) > now && /^[a-f0-9-]{36}$/.test(id)) return id;
    const next = crypto.randomUUID();
    localStorage.setItem(key, String(now + 7 * 86400000) + '|' + next);
    return next;
  } catch {
    // Browsers with storage disabled must still be able to submit.
    return undefined;
  }
}
