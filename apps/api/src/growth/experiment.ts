export const firstDay = '2026-12-26';

const midnight = Date.parse(`${firstDay}T00:00:00+08:00`);
const oddUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{11}[13579bdf]$/i;

export function arm(member: string, now: number): 'A' | 'B' {
  return now >= midnight && oddUuid.test(member) ? 'B' : 'A';
}

export function balanceRotation<T extends string>(slots: readonly T[], enabled: boolean, lowUrgent: boolean): T[] {
  const out = [...slots];
  if (!enabled || !lowUrgent) return out;
  const first = out.findIndex(s => s === 'urgent');
  if (first < 3) return out;
  for (let i = 2; i >= 0; i--) {
    if (out[i] === 'new') continue;
    [out[i], out[first]] = [out[first] as T, out[i] as T];
    break;
  }
  return out;
}
