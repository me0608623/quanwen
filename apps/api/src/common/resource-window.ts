export interface ResourceSnapshot {
  samples: number;
  rssMiB: number | null;
  waiting: number | null;
  growing: boolean;
  congested: boolean;
  high: boolean;
}

interface Sample {
  rss: number;
  waiting: number;
}

const CAPACITY = 30;
const FLAG_WINDOW = 3;
const CHUNK = 10;
const GROWTH_DELTA = 16;
const HIGH_RSS = 420;

export class ResourceWindow {
  private readonly samples: Sample[] = [];

  observe(rssMiB: number, waiting: number): ResourceSnapshot {
    if (!Number.isFinite(rssMiB) || rssMiB < 0 || !Number.isFinite(waiting) || waiting < 0) {
      return this.snapshot();
    }
    this.samples.push({ rss: rssMiB, waiting });
    if (this.samples.length > CAPACITY) this.samples.shift();
    return this.snapshot();
  }

  snapshot(): ResourceSnapshot {
    const n = this.samples.length;
    const last = n > 0 ? this.samples[n - 1] : undefined;
    return {
      samples: n,
      rssMiB: last ? last.rss : null,
      waiting: last ? last.waiting : null,
      growing: this.isGrowing(),
      congested: this.allOfLast(FLAG_WINDOW, (s) => s.waiting > 0),
      high: this.allOfLast(FLAG_WINDOW, (s) => s.rss >= HIGH_RSS),
    };
  }

  private isGrowing(): boolean {
    if (this.samples.length < CAPACITY) return false;
    let prevMin = Infinity;
    for (let i = 0; i < CAPACITY; i += CHUNK) {
      let min = Infinity;
      for (let j = i; j < i + CHUNK; j += 1) {
        const s = this.samples[j];
        if (s) min = Math.min(min, s.rss);
      }
      if (i > 0 && min - prevMin < GROWTH_DELTA) return false;
      prevMin = min;
    }
    return true;
  }

  private allOfLast(count: number, pred: (s: Sample) => boolean): boolean {
    const n = this.samples.length;
    if (n < count) return false;
    for (let i = n - count; i < n; i += 1) {
      const s = this.samples[i];
      if (!s || !pred(s)) return false;
    }
    return true;
  }
}
