const TRANSIENT = new Set([408, 425, 502, 503, 504, 520, 521, 522, 523, 524]);

function hintOf(retryAfter) {
  return typeof retryAfter === 'string' && retryAfter.trim() !== ''
    ? retryAfter.trim()
    : null;
}

export function classifyStatus(status, expected, retryAfter) {
  if (expected !== 200 && expected !== 401) return 'unknown';
  if (!Number.isInteger(status) || status < 100 || status > 599) return 'unknown';
  if (status === expected) return 'inspect';
  if (status === 429) return { limited: true, hint: hintOf(retryAfter) };
  if (TRANSIENT.has(status)) {
    const hint = hintOf(retryAfter);
    return hint === null ? 'unknown' : { limited: true, hint };
  }
  return 'bad';
}
