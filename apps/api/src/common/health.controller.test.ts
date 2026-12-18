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
      status: 'ok', checks: { redis: { status: 'disabled' }, db: { status: 'up' } },
    });
    expect(ping).not.toHaveBeenCalled();
    db.execute.mockRejectedValueOnce(new Error('offline'));
    await expect(controller.ready()).rejects.toMatchObject({ status: 503 });
  });

  it.each([['production', 'true'], ['development', 'false']])(
    'requires Redis in %s with USE_PG_MEM=%s', async (env, mem) => {
      const { controller } = setup();
      vi.stubEnv('NODE_ENV', env);
      vi.stubEnv('USE_PG_MEM', mem);
      await expect(controller.ready()).rejects.toMatchObject({ status: 503 });
    },
  );

  it('never ignores an explicitly configured Redis', async () => {
    const { controller, ping } = setup(true);
    await expect(controller.ready()).rejects.toMatchObject({ status: 503 });
    ping.mockResolvedValue(true);
    expect(await controller.ready()).toMatchObject({ checks: { redis: { status: 'up' } } });
  });
});
