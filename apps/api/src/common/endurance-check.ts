export type EnduranceRow = {
  sec: number;
  rss: number;
  requests: number;
  errors: number;
  p95: number;
};

export type EnduranceResult = { pass: boolean; reason: string };

export function checkEndurance(rows: readonly EnduranceRow[]): EnduranceResult {
  const fail = (reason: string): EnduranceResult => ({ pass: false, reason });
  if (rows.length < 301) return fail('samples');
  if (rows[0]?.sec !== 0) return fail('start');
  let prev: EnduranceRow | undefined;
  let early = Infinity;
  let late = Infinity;
  for (const row of rows) {
    const { sec, rss, requests, errors, p95 } = row;
    if (![sec, rss, requests, errors, p95].every(Number.isFinite)) return fail('nan');
    if (rss <= 0) return fail('rss');
    if (sec < 0 || requests < 0 || errors < 0 || p95 < 0) return fail('negative');
    if (errors > 0) return fail('errors');
    if (prev !== undefined) {
      if (sec <= prev.sec) return fail('sec');
      if (requests <= prev.requests) return fail('requests');
      if (sec - prev.sec > 90) return fail('gap');
    }
    if (sec >= 1800 && sec <= 3600 && rss < early) early = rss;
    if (sec >= 16200 && sec <= 18000 && rss < late) late = rss;
    prev = row;
  }
  if (prev === undefined || prev.sec < 18000) return fail('short');
  if (early === Infinity || late === Infinity) return fail('window');
  if (late - early > 65536) return fail('leak');
  return { pass: true, reason: 'ok' };
}
