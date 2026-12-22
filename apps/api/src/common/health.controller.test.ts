import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppDb } from '../db';
import { HealthController } from './health.controller';
import { RedisService } from './redis/redis.service';

afterEach(() => vi.unstubAllEnvs());

function setup(configured = false) {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('USE_PG_MEM', 'true');
  vi.stubEnv('REDIS_URL', configured ? 'redis://localhost' : '');
  const db = { execute: vi.fn().mockResolvedValue([]) };
  const redis = new RedisService();
  const ping = vi.spyOn(redis, 'ping').mockResolvedValue(false);
  return { controller: new HealthController(db as unknown as AppDb, redis), ping, db };
}

describe('readiness', () => {
  it('reports disabled only for optional Redis and still requires PGlite', async () => {
    const { controller, ping, db } = setup();
    expect(await controller.ready()).toMatchObject({
      status: 'ok',
      checks: { redis: { status: 'disabled' }, db: { status: 'up' } },
    });
    expect(ping).not.toHaveBeenCalled();
    db.execute.mockRejectedValueOnce(new Error('offline'));
    await expect(controller.ready()).rejects.toMatchObject({ status: 503 });
  });

  it.each([
    ['production', 'true'],
    ['development', 'false'],
  ])('requires Redis in %s with USE_PG_MEM=%s', async (env, mem) => {
    const { controller } = setup();
    vi.stubEnv('NODE_ENV', env);
    vi.stubEnv('USE_PG_MEM', mem);
    await expect(controller.ready()).rejects.toMatchObject({ status: 503 });
  });

  it('never ignores an explicitly configured Redis', async () => {
    const { controller, ping } = setup(true);
    await expect(controller.ready()).rejects.toMatchObject({ status: 503 });
    ping.mockResolvedValue(true);
    expect(await controller.ready()).toMatchObject({ checks: { redis: { status: 'up' } } });
  });
});

it('bounds slow readiness checks, shares pending work and recovers without leaking errors', async () => {
  vi.useFakeTimers();
  try {
    const { controller, db } = setup();
    let release!: () => void;
    db.execute.mockReturnValueOnce(new Promise<void>((resolve) => (release = resolve)));
    const pending = Promise.all(
      [controller.ready(), controller.ready()].map((p) => p.catch((e) => e.getResponse())),
    );
    await vi.advanceTimersByTimeAsync(3000);
    expect((await pending).map((r) => r.checks.db.error)).toEqual(['timeout', 'timeout']);
    expect(db.execute).toHaveBeenCalledOnce();
    expect((await controller.ready()).status).toBe('ok');
    release();
    await vi.advanceTimersByTimeAsync(0);
    db.execute.mockRejectedValueOnce(new Error('private_db_url'));
    const failed = await controller.ready().catch((e) => e.getResponse());
    expect(failed.checks.db.error).toBe('unavailable');
    expect(JSON.stringify(failed)).not.toContain('private_db_url');
    expect((await controller.ready()).status).toBe('ok');
  } finally {
    vi.useRealTimers();
  }
});
