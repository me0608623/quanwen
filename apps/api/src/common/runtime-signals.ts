// Bounded, process-local samples. Never retain paths, credentials, prompts or answers.
type Outcome = 'ok' | 'limited' | 'timeout' | 'failed';
type Sample = { at: number; ms: number; error: boolean };
type Attempt = { at: number; model: string; outcome: Outcome; backup: boolean };
type QuerySample = { at: number; ms: number };
const windowMs = 15 * 60_000;

// Fixed-capacity ring with O(1) overwrite; iteration yields oldest first.
class Ring<T> {
  private readonly buf: (T | undefined)[];
  private head = 0; // next write index
  private size = 0;
  constructor(private readonly cap: number) { this.buf = new Array(cap); }
  push(item: T) {
    this.buf[this.head] = item;
    this.head = (this.head + 1) % this.cap;
    if (this.size < this.cap) this.size++;
  }
  *items(): Generator<T> {
    const start = (this.head - this.size + this.cap) % this.cap;
    for (let i = 0; i < this.size; i++) yield this.buf[(start + i) % this.cap] as T;
  }
}

export class RuntimeSignals {
  private readonly submissions = new Ring<QuerySample>(2048);
  submission(ms: number, at = Date.now()) {
    if (Number.isFinite(ms) && ms >= 0) this.submissions.push({ ms, at });
  }

  private readonly http = new Ring<Sample>(2048);
  private readonly ai = new Ring<Attempt>(512);
  private readonly db = new Ring<QuerySample>(1024);

  response(ms: number, status: number, at = Date.now()) {
    this.http.push({ at, ms: Math.max(ms, 0), error: status >= 500 });
  }

  attempt(model: string, outcome: Outcome, backup: boolean, at = Date.now()) {
    const name = ['glm-4.7-flash', 'glm-4.5-flash', 'cf-qwen3.8-27b', 'or-glm-5.3-free'].includes(model) ? model : 'other';
    this.ai.push({ at, model: name, outcome, backup });
  }

  query(ms: number, at = Date.now()) {
    if (!Number.isFinite(ms)) return;
    this.db.push({ at, ms: Math.max(ms, 0) });
  }

  snapshot(now = Date.now()) {
    const inWindow = (at: number) => at > now - windowMs && at <= now;
    const saved = [...this.submissions.items()].filter(r => inWindow(r.at)).map(r => Math.ceil(r.ms)).sort((a,b) => a-b);
    const calls = [...this.http.items()].filter(r => inWindow(r.at));
    const latencies = calls.map(r => r.ms).sort((a, b) => a - b);
    const models = [...this.ai.items()].filter(r => inWindow(r.at));
    const db = [...this.db.items()].filter(r => inWindow(r.at));
    const dbLatencies = db.map(r => r.ms).sort((a, b) => a - b);
    const rank = (sorted: number[], q: number) => sorted[Math.max(1, Math.ceil(sorted.length * q)) - 1] ?? null;
    return {
      savedCount: saved.length, submitP95: rank(saved, .95),
      requests: calls.length, errors: calls.filter(r => r.error).length,
      p95: rank(latencies, .95),
      attempts: models.length, limited: models.filter(r => r.outcome === 'limited').length,
      failures: models.filter(r => r.outcome !== 'ok').length,
      backups: models.filter(r => r.backup).length,
      rescued: models.filter(r => r.backup && r.outcome === 'ok').length,
      events: models.filter(r => r.backup || r.outcome !== 'ok').slice(-5).reverse(),
      dbSamples: db.length, dbP95: rank(dbLatencies, .95), slowQueries: db.filter(r => r.ms >= 500).length,
      p99: rank(latencies, .99), slowRequests: calls.filter(r => r.ms > 500).length,
    };
  }
}
export const runtime = new RuntimeSignals();

// Time only the awaited preflight, including pool queueing. Never log SQL or arguments.
export async function timedRead<T>(read: PromiseLike<T>): Promise<T> {
  const start = performance.now();
  try {
    return await read;
  } finally {
    runtime.query(Math.floor(performance.now() - start));
  }
}
