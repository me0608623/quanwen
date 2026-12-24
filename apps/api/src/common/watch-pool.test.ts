import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PoolWatch } from './pool-watch';
import { watchPool } from './watch-pool';

type PoolLike = Pick<import('pg').Pool, 'on' | 'off' | 'waitingCount'>;

const makePool = (
  waitingCount: number,
): { pool: PoolLike; emitter: EventEmitter } => {
  const emitter = new EventEmitter();
  return { emitter, pool: Object.assign(emitter, { waitingCount }) as unknown as PoolLike };
};

describe('watchPool', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('samples immediately then every 60s', () => {
    const { pool } = makePool(3);
    const watch = { connection: vi.fn(), sample: vi.fn() };
    const cleanup = watchPool(pool, watch, () => 128);
    try {
      expect(watch.sample).toHaveBeenCalledWith(128, 3);
      expect(watch.sample).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(60_000);
      expect(watch.sample).toHaveBeenCalledTimes(2);
    } finally {
      cleanup();
    }
  });

  it('error sets down and acquire clears', () => {
    const { pool, emitter } = makePool(0);
    const watch = { connection: vi.fn(), sample: vi.fn() };
    const cleanup = watchPool(pool, watch, () => 0);
    try {
      emitter.emit('error', new Error('boom'));
      expect(watch.connection).toHaveBeenLastCalledWith(true);
      emitter.emit('acquire');
      expect(watch.connection).toHaveBeenLastCalledWith(false);
    } finally {
      cleanup();
    }
  });

  it('cleanup removes listeners and timers', () => {
    const { pool, emitter } = makePool(0);
    const watch = { connection: vi.fn(), sample: vi.fn() };
    const cleanup = watchPool(pool, watch, () => 0);
    cleanup();
    expect(emitter.listenerCount('error')).toBe(0);
    expect(emitter.listenerCount('acquire')).toBe(0);
    vi.advanceTimersByTime(120_000);
    expect(watch.sample).toHaveBeenCalledTimes(1);
  });
});
