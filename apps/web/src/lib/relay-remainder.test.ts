// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENV_KEY = "NEXT_PUBLIC_CLOSED_BETA";
const originalEnv = process.env[ENV_KEY];

function relayResponse(status: number, retryAfter?: string): Response {
  const headers = new Headers({ "x-qw-wake": "limited" });
  if (retryAfter !== undefined) {
    headers.set("retry-after", retryAfter);
  }
  const res = new Response(null, { status, headers });
  Object.defineProperty(res, "url", {
    value: `${location.origin}/api/closed-relay`,
  });
  return res;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  process.env[ENV_KEY] = "1";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (originalEnv === undefined) {
    delete process.env[ENV_KEY];
  } else {
    process.env[ENV_KEY] = originalEnv;
  }
});

describe("ensureClosedReady", () => {
  it("shares one request across concurrent callers for a 202 limited Retry-After 9 relay", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(relayResponse(202, "9"))
      .mockResolvedValue(relayResponse(204));
    vi.stubGlobal("fetch", fetchMock);
    const { ensureClosedReady, closedRetryAt } = await import("./closed-ready");

    const start = Date.now();
    const callers = [
      ensureClosedReady(),
      ensureClosedReady(),
      ensureClosedReady(),
    ];
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(closedRetryAt()).toBe(start + 9000);

    await vi.advanceTimersByTimeAsync(8999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const late = ensureClosedReady();

    await vi.advanceTimersByTimeAsync(3001);
    await expect(Promise.all([...callers, late])).resolves.toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(ensureClosedReady()).resolves.toBe(true);
  });

  it("floors a 202 limited Retry-After 1 relay to a 4s minimum pause", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(relayResponse(202, "1"))
      .mockResolvedValue(relayResponse(204));
    vi.stubGlobal("fetch", fetchMock);
    const { ensureClosedReady, closedRetryAt } = await import("./closed-ready");

    const start = Date.now();
    const done = ensureClosedReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(closedRetryAt()).toBe(start + 4000);

    await vi.advanceTimersByTimeAsync(3999);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3001);
    await expect(done).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    { label: "429", status: 429, retryAfter: "9" },
    { label: "503", status: 503, retryAfter: "9" },
    { label: "202 with a non-numeric Retry-After", status: 202, retryAfter: "soon" },
    { label: "202 with a zero Retry-After", status: 202, retryAfter: "0" },
  ])(
    "keeps the full 60s cooldown for $label",
    async ({ status, retryAfter }) => {
      vi.spyOn(Math, "random").mockReturnValue(0);
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(relayResponse(status, retryAfter))
        .mockResolvedValue(relayResponse(204));
      vi.stubGlobal("fetch", fetchMock);
      const { ensureClosedReady, closedRetryAt } = await import("./closed-ready");

      const start = Date.now();
      const done = ensureClosedReady();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(closedRetryAt()).toBe(start + 60000);

      await vi.advanceTimersByTimeAsync(59999);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(3001);
      await expect(done).resolves.toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );
});
