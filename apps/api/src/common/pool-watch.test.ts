import { describe, expect, it } from 'vitest';
import { PoolWatch } from './pool-watch';

function setup() {
  const events: string[] = [];
  const watch = new PoolWatch((event: string) => {
    events.push(event);
  });
  return { events, watch };
}

describe('PoolWatch', () => {
  it('emits a single notification per issue', () => {
    const { events, watch } = setup();
    watch.connection(true);
    watch.connection(true);
    expect(events).toEqual(['connection:on']);
  });

  it('clears connection on connection(false) and keeps queue independent', () => {
    const { events, watch } = setup();
    watch.queue(true);
    watch.connection(true);
    expect([...watch.snapshot().alerts].sort()).toEqual(['connection', 'queue']);
    watch.connection(false);
    expect(events).toEqual(['queue:on', 'connection:on', 'connection:off']);
    expect(watch.snapshot().alerts).toEqual(['queue']);
  });

  it('congests after 3 consecutive waiting > 0 and resets at 0', () => {
    const { events, watch } = setup();
    const congested = (): string[] => events.filter((e) => e.startsWith('congested'));
    for (let i = 0; i < 3; i += 1) watch.sample(64, 1);
    expect(congested()).toEqual(['congested:on']);
    watch.sample(64, 0);
    expect(congested()).toEqual(['congested:on', 'congested:off']);
    expect(watch.snapshot().congested).toBe(false);
  });

  it('runs a deterministic 24h lifecycle with two alert cycles', () => {
    const { watch, events } = setup();
    const bursts: Array<[number, number]> = [[500, 515], [1100, 1115]];
    const inBurst = (minute: number) =>
      bursts.some(([start, end]) => minute >= start && minute < end);
    for (let minute = 0; minute < 1440; minute += 1) {
      const burst = inBurst(minute);
      watch.sample(burst ? 450 : 120, burst ? 4 : 0);
      if (burst) {
        watch.connection(true);
      } else if (bursts.some(([, end]) => minute === end)) {
        watch.connection(false);
      }
    }
    for (const alert of ['high', 'congested', 'connection'] as const) {
      expect(events.filter((event) => event === `${alert}:on`)).toHaveLength(2);
      expect(events.filter((event) => event === `${alert}:off`)).toHaveLength(2);
    }
    expect(watch.snapshot().alerts).toEqual([]);
    expect(watch.snapshot().samples).toBe(30);
  });
});
