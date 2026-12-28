import { describe, expect, it, vi } from "vitest";
import { HealthController } from "./health.controller";

type Failure = {
  getStatus: () => number;
  getResponse: () => { checks: { db: { error?: string } } };
};

describe("HealthController outstanding check cap", () => {
  it("caps pending db checks at two and recovers after settlement", async () => {
    vi.useFakeTimers();
    try {
      const db = { execute: vi.fn() };
      const redis = { configured: true, ping: vi.fn(async () => true) };
      const controller = new HealthController(db as never, redis as never);
      const pend: ((value: unknown) => void)[] = [];
      db.execute.mockImplementation(
        () => new Promise<unknown>((resolve) => pend.push(resolve)),
      );
      const flush = async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      };
      const fails = (e: unknown) => {
        const err = e as Failure;
        expect(err.getStatus()).toBe(503);
        expect(err.getResponse().checks.db.error).toBe("timeout");
      };
      const expired = async () => {
        const caught = controller.ready().catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(3000);
        fails(await caught);
      };
      await expired();
      await expired();
      for (let i = 0; i < 20; i += 1)
        fails(await controller.ready().catch((e: unknown) => e));
      expect(db.execute).toHaveBeenCalledTimes(2);
      expect(redis.ping).toHaveBeenCalledTimes(22);
      pend[0](undefined);
      await flush();
      db.execute.mockImplementationOnce(async () => []);
      expect((await controller.ready()).status).toBe("ok");
      pend[1](undefined);
      await flush();
    } finally {
      vi.useRealTimers();
    }
  });
});
