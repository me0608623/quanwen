// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("persistent provider limit", () => {
  it("gives up after the third limited probe and honors the cooldown", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
    const responses: Array<{ status: number; headers: Record<string, string> }> = [
      { status: 202, headers: { "x-qw-wake": "limited", "retry-after": "60" } },
      { status: 202, headers: { "x-qw-wake": "limited", "retry-after": "75" } },
      { status: 202, headers: { "x-qw-wake": "limited", "retry-after": "90" } },
      { status: 204, headers: {} },
    ];
    const fetchMock = vi.fn(async () => {
      const { status, headers } = responses.shift()!;
      return new Response(null, { status, headers });
    });
    vi.stubGlobal("fetch", fetchMock);
    const start = Date.now();
    const { ensureClosedReady, closedState, closedRetryAt } = await import("./closed-ready");
    const pending = ensureClosedReady();
    await vi.advanceTimersByTimeAsync(134999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe(false);
    expect(closedState()).toBe("unavailable");
    expect(closedRetryAt()).toBe(start + 225000);
    await vi.advanceTimersByTimeAsync(89999);
    expect(await ensureClosedReady(true)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(await ensureClosedReady(true)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
