import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleRecheck } from "./recheck-once";
const flush = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
describe("scheduleRecheck", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it("runs exactly once at the deadline when visible and online", async () => {
    const run = vi.fn();
    scheduleRecheck(Date.now() + 1000, run);
    await flush(999);
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await flush();
    expect(run).not.toHaveBeenCalled();
    await flush(1);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("waits while hidden, then fires once when visible", async () => {
    const run = vi.fn();
    const spy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    scheduleRecheck(Date.now() + 500, run);
    await flush(500);
    expect(run).not.toHaveBeenCalled();
    spy.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("cancel prevents callbacks and NaN deadline is ignored", async () => {
    const run = vi.fn();
    const cancel = scheduleRecheck(Date.now() + 300, run);
    cancel();
    cancel();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await flush(600);
    expect(run).not.toHaveBeenCalled();
    scheduleRecheck(NaN, run);
    await flush(600);
    expect(run).not.toHaveBeenCalled();
  });
});
