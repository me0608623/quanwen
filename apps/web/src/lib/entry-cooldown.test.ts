import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitForHealth } from "./wait-for-health";

describe("waitForHealth entry cooldown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns a throttled health immediately preserving retryAt", async () => {
    const start = Date.now();
    const probe = vi.fn(async () => ({ ready: false, retryAt: start + 60_000, throttled: true }));
    const health = await waitForHealth(probe, new AbortController().signal);
    expect(health).toEqual({ ready: false, retryAt: start + 60_000, throttled: true });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a normal health only after its retryAt gap", async () => {
    const start = Date.now();
    const probe = vi.fn()
      .mockResolvedValueOnce({ ready: false, retryAt: start + 8_000 })
      .mockResolvedValue({ ready: true, retryAt: start });
    const pending = waitForHealth(probe, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const health = await pending;
    expect(health.ready).toBe(true);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("resolves unavailable when aborted during the retry delay", async () => {
    const controller = new AbortController();
    const probe = vi.fn(async () => ({ ready: false, retryAt: Date.now() + 8_000 }));
    const pending = waitForHealth(probe, controller.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    const health = await pending;
    expect(health).toMatchObject({ ready: false });
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
