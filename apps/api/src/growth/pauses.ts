const TTL = 2 * 60 * 60 * 1000;
const MIN_AGE = 15 * 60 * 1000;

type Entry = { question: string; at: number };

export class Pauses {
  private readonly map = new Map<string, Entry>();

  constructor(private readonly limit = 20000) {}

  remember(key: string, question: string, now = Date.now()): void {
    this.prune(now);
    if (this.map.has(key)) return;
    this.map.set(key, { question, at: now });
    while (this.map.size > this.limit) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  top(live: string[], allowed: string[], now = Date.now()): { question: string; count: number }[] {
    this.prune(now);
    const counts = new Map<string, number>();
    for (const key of new Set(live)) {
      const e = this.map.get(key);
      if (!e) continue;
      const age = now - e.at;
      if (age < MIN_AGE || age >= TTL) continue;
      if (!allowed.includes(e.question)) continue;
      counts.set(e.question, (counts.get(e.question) ?? 0) + 1);
    }
    return [...counts]
      .filter(([, c]) => c >= 5)
      .sort((a, b) => b[1] - a[1] || allowed.indexOf(a[0]) - allowed.indexOf(b[0]))
      .slice(0, 3)
      .map(([question, count]) => ({ question, count }));
  }

  private prune(now: number): void {
    // Insertion order avoids scanning every live revision on every autosave.
    // top also checks age independently if the system clock changed.
    for (const [k, e] of this.map) {
      if (now - e.at < TTL) break;
      this.map.delete(k);
    }
  }
}
