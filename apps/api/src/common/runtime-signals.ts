// Bounded, process-local samples. Never retain paths, credentials, prompts or answers.
type Outcome = 'ok' | 'limited' | 'timeout' | 'failed';
type Sample = { at: number; ms: number; error: boolean };
type Attempt = { at: number; model: string; outcome: Outcome; backup: boolean };
const windowMs = 15 * 60_000;

export class RuntimeSignals {
  private readonly http: Sample[] = [];
  private readonly ai: Attempt[] = [];

  response(ms: number, status: number, at = Date.now()) {
    this.http.push({ at, ms: Math.max(ms, 0), error: status >= 500 });
    if (this.http.length > 2048) this.http.shift();
  }

  attempt(model: string, outcome: Outcome, backup: boolean, at = Date.now()) {
    const name = ['glm-4.7-flash', 'glm-4.5-flash', 'cf-qwen3.8-27b', 'or-glm-5.3-free'].includes(model) ? model : 'other';
    this.ai.push({ at, model: name, outcome, backup });
    if (this.ai.length > 512) this.ai.shift();
  }

  snapshot(now = Date.now()) {
    const calls = this.http.filter(r => r.at > now - windowMs);
    const latencies = calls.map(r => r.ms).sort((a,b) => a-b);
    const models = this.ai.filter(r => r.at > now - windowMs);
    return {
      requests: calls.length, errors: calls.filter(r => r.error).length,
      p95: latencies[Math.ceil(calls.length * .95) - 1] ?? null,
      attempts: models.length, limited: models.filter(r => r.outcome === 'limited').length,
      failures: models.filter(r => r.outcome !== 'ok').length,
      backups: models.filter(r => r.backup).length,
      rescued: models.filter(r => r.backup && r.outcome === 'ok').length,
      events: models.filter(r => r.backup || r.outcome !== 'ok').slice(-5).reverse(),
    };
  }
}
export const runtime = new RuntimeSignals();
