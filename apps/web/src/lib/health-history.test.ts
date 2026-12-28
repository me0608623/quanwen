// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function throttledResponse() {
  return {
    ok: false,
    status: 429,
    statusText: "Too Many Requests",
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "x-render-routing" ? "hibernate-rate-limited" : null,
    },
    json: async () => ({}),
    text: async () => "",
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(0);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => throttledResponse());
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("closed health strike history", () => {
  it("resets strikes when a confirmed notice lands well past expiry", async () => {
    const { checkClosedHealth, noteClosedThrottle } = await import("./closed-health");
    const base = "https://example.test/stale-notice";

    const first = await checkClosedHealth(base);
    expect(first).toMatchObject({ ready: false, throttled: true });
    expect(first.retryAt - Date.now()).toBe(60000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cached until retryAt.
    vi.advanceTimersByTime(59999);
    expect((await checkClosedHealth(base)).retryAt).toBe(60000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    const second = await checkClosedHealth(base);
    expect(second.retryAt - Date.now()).toBe(75000);
    expect(second.retryAt).toBe(135000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(74999);
    expect((await checkClosedHealth(base)).retryAt).toBe(135000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Second expiry plus 300000: the previous window is stale, so strikes reset.
    vi.advanceTimersByTime(1 + 300000);
    noteClosedThrottle(base, Date.now() + 60000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(59999);
    expect((await checkClosedHealth(base)).retryAt).toBe(495000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(1);
    const third = await checkClosedHealth(base);
    expect(third.retryAt - Date.now()).toBe(75000);
    expect(third.retryAt - Date.now()).not.toBe(90000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("keeps escalation when the notice lands just inside the stale window", async () => {
    const { checkClosedHealth, noteClosedThrottle } = await import("./closed-health");
    const base = "https://example.test/fresh-notice";

    const first = await checkClosedHealth(base);
    expect(first.retryAt - Date.now()).toBe(60000);

    vi.advanceTimersByTime(60000);
    const second = await checkClosedHealth(base);
    expect(second.retryAt - Date.now()).toBe(75000);
    expect(second.retryAt).toBe(135000);

    // 299999 after expiry is still inside the stale window.
    vi.advanceTimersByTime(75000 + 299999);
    noteClosedThrottle(base, Date.now() + 60000);

    vi.advanceTimersByTime(60000);
    const third = await checkClosedHealth(base);
    expect(third.retryAt - Date.now()).toBe(90000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
