import { afterEach, describe, expect, it, vi } from "vitest";
import { checkClosedHealth } from "./closed-health";

describe("checkClosedHealth", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("shares one in-flight GET and one 65000ms timeout across concurrent callers", async () => {
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() => new AbortController().signal);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ status: "ok" }));

    const base = "https://demo.invalid";

    const [first, second] = await Promise.all([
      checkClosedHealth(base),
      checkClosedHealth(base),
    ]);

    expect(first.ready).toBe(true);
    expect(second.ready).toBe(true);
    expect(typeof first.retryAt).toBe("number");
    expect(typeof second.retryAt).toBe("number");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      base + "/health",
      expect.objectContaining({ cache: "no-store", redirect: "error" }),
    );

    expect(timeoutSpy).toHaveBeenCalledTimes(1);
    expect(timeoutSpy).toHaveBeenCalledWith(65000);
  });
});
