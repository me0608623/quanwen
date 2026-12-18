import { afterEach, expect, it, vi } from 'vitest';
import { RedisService } from './redis.service';

const client = vi.hoisted(() => ({
  connect: vi.fn(),
  ping: vi.fn(),
  on: vi.fn(),
  quit: vi.fn(),
}));

vi.mock('ioredis', () => ({
  default: class {
    constructor() { return client; }
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it('shares the initial connection and waits for readiness before pinging', async () => {
  vi.stubEnv('REDIS_URL', 'redis://localhost');
  const redis = new RedisService();
  let signalReady!: () => void;
  const ready = new Promise<void>((resolve) => { signalReady = resolve; });
  client.connect.mockReturnValue(ready);
  client.ping.mockResolvedValue('PONG');
  const results = Promise.all([redis.ping(), redis.ping()]);
  await vi.waitFor(() => expect(client.connect).toHaveBeenCalledOnce());
  expect(client.ping).not.toHaveBeenCalled();
  signalReady();
  await expect(results).resolves.toEqual([true, true]);
  expect(client.ping).toHaveBeenCalledTimes(2);
  await redis.onModuleDestroy();
});

it('retains the configured client for reconnects after a failed initial connection', async () => {
  vi.stubEnv('REDIS_URL', 'redis://localhost');
  const redis = new RedisService();
  client.connect.mockRejectedValue(new Error('offline'));
  client.ping.mockRejectedValueOnce(new Error('offline')).mockResolvedValue('PONG');
  await expect(redis.ping()).resolves.toBe(false);
  expect(await redis.getClient()).toBe(client);
  await expect(redis.ping()).resolves.toBe(true);
  await redis.onModuleDestroy();
});
