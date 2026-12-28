import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const ORIGIN = "https://test.invalid";

type ClosedReadyModule = typeof import("./closed-ready");

let mod!: ClosedReadyModule;
let fetchMock!: Mock<() => Promise<Response>>;

function fakeResponse(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers });
}

const overBudgetCases = [
  {
    label: "429 with a 900s Retry-After beyond its 720s budget",
    status: 429,
    headers: { "Retry-After": "900" },
    hintMs: 900_000,
  },
  {
    label: "503 with a 420s Retry-After beyond its 300s budget",
    status: 503,
    headers: { "Retry-After": "420" },
    hintMs: 420_000,
  },
  {
    label: "202 with a canonical HTTP date 600s ahead beyond its 300s budget",
    status: 202,
    headers: { "Retry-After": new Date(T0 + 600_000).toUTCString() },
    hintMs: 600_000,
  },
];

describe("closed-ready cooldown", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
    fetchMock = vi.fn(async () => fakeResponse(204));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { origin: ORIGIN });
    mod = await import("./closed-ready");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each(overBudgetCases)("goes unavailable immediately for $label", async ({ status, headers, hintMs }) => {
    fetchMock.mockResolvedValueOnce(fakeResponse(status, headers));

    await expect(mod.ensureClosedReady()).resolves.toBe(false);

    expect(mod.closedState()).toBe("unavailable");
    expect(mod.closedRetryAt()).toBe(T0 + hintMs);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns false without a second fetch 1ms before expiry, then succeeds at expiry", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(503, { "Retry-After": "420" }));

    await expect(mod.ensureClosedReady()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(420_000 - 1);
    await expect(mod.ensureClosedReady(true)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    fetchMock.mockResolvedValueOnce(fakeResponse(204));
    await expect(mod.ensureClosedReady(true)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mod.closedRetryAt()).toBe(0);
  });

  it("exposes limited while waiting for a 120s Retry-After and recovers without an early probe", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(503, { "Retry-After": "120", "x-qw-wake": "limited" }));

    const pending = mod.ensureClosedReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(mod.closedState()).toBe("limited");
    expect(mod.closedRetryAt()).toBe(T0 + 120_000);

    await vi.advanceTimersByTimeAsync(119_999);
    expect(mod.ensureClosedReady(true)).toBe(pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(fakeResponse(204));
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mod.closedRetryAt()).toBe(0);
  });
});
