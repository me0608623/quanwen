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
});
