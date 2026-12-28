import { beforeEach, afterEach, expect, it, vi } from "vitest";
vi.mock("./closed-origin", () => ({ NORTHFLANK_PIN: "" }));
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
it("shares a wake beyond the old 80 second timeout, then stops probing while idle", async () => {
  const start = Date.now();
  const fetcher = vi.fn(async () =>
    Date.now() - start >= 180000
      ? new Response(null, { status: 204 })
      : new Response(null, { status: 202, headers: { "retry-after": "20" } }),
  );
  vi.stubGlobal("fetch", fetcher);
  const { ensureClosedReady, closedState } = await import("./closed-ready");
  const first = ensureClosedReady();
  expect(ensureClosedReady(true)).toBe(first);
  await vi.advanceTimersByTimeAsync(2000);
  expect(closedState()).toBe("waking");
  await vi.advanceTimersByTimeAsync(100000);
  expect(closedState()).toBe("slow");
  await vi.advanceTimersByTimeAsync(81000);
  expect(await first).toBe(true);
  expect(closedState()).toBe("ready");
  expect(await ensureClosedReady()).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(10);
  expect(fetcher).toHaveBeenCalledWith(
    "/api/v1/beta/connection",
    expect.objectContaining({
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }),
  );
  await vi.advanceTimersByTimeAsync(16 * 60000);
  expect(fetcher).toHaveBeenCalledTimes(10);
  await ensureClosedReady();
  expect(fetcher).toHaveBeenCalledTimes(11);
});
it("rejects HTML and 503, times out, then recovers on explicit retry", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response("<html>hold</html>"))
    .mockResolvedValue(new Response("", { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  const { ensureClosedReady, closedState } = await import("./closed-ready");
  const pending = ensureClosedReady();
  await vi.advanceTimersByTimeAsync(301000);
  expect(await pending).toBe(false);
  expect(closedState()).toBe("unavailable");
  expect(fetcher.mock.calls.length).toBeLessThanOrEqual(28);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect(await ensureClosedReady(true)).toBe(true);
});
it("blocks offline operations and recovers when online without automatic submission", async () => {
  const online = vi
    .spyOn(window.navigator, "onLine", "get")
    .mockReturnValue(false);
  const fetcher = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const { ensureClosedReady, closedState } = await import("./closed-ready");
  expect(await ensureClosedReady()).toBe(false);
  expect(closedState()).toBe("offline");
  expect(fetcher).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  expect(await ensureClosedReady(true)).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
});
it("does not deliver a queued mutation after an account change", async () => {
  const { api } = await import("./api");
  const { setToken } = await import("./token");
  setToken("old", "first");
  const adapter = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      setToken("next", "second");
      return new Response(null, { status: 204 });
    }),
  );
  await expect(
    api.post("/tasks/fixture/submit", {}, { adapter }),
  ).rejects.toThrow(/Session changed/);
  expect(adapter).not.toHaveBeenCalled();
});
it("does not retry an ambiguous HTTP 503 from a write", async () => {
  const { api } = await import("./api");
  const { setToken } = await import("./token");
  setToken("first", "first");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 })),
  );
  const adapter = vi.fn(async () => {
    throw Object.assign(new Error("unavailable"), {
      response: { status: 503 },
    });
  });
  await expect(
    api.post("/promotions/merchant/redeem", {}, { adapter }),
  ).rejects.toThrow("unavailable");
  expect(adapter).toHaveBeenCalledOnce();
  expect((await import("./closed-ready")).closedState()).toBe("unavailable");
});
it("uses a single anonymous browser visit, then verifies the relay before releasing callers", async () => {
  vi.stubGlobal("location", { origin: "https://beta.quanwen.tw" });
  const send = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const { ensureClosedReady, closedState } = await import("./closed-ready");
  const tasks = Promise.all(
    Array.from({ length: 65 }, () => ensureClosedReady()),
  );
  await vi.advanceTimersByTimeAsync(2000);
  expect(closedState()).toBe("waking");
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]).toEqual([
    "https://quanwen-api.onrender.com/health",
    expect.objectContaining({
      credentials: "omit",
      referrerPolicy: "no-referrer",
      mode: "cors",
      redirect: "error",
    }),
  ]);
  await vi.advanceTimersByTimeAsync(4000);
  expect((await tasks).every(Boolean)).toBe(true);
  expect(send.mock.calls.slice(1).map(([url]) => url)).toEqual([
    "/api/v1/beta/connection",
    "/api/v1/beta/connection",
  ]);
});
it("keeps the relay available when a browser cannot connect to the public health endpoint", async () => {
  vi.stubGlobal("location", { origin: "https://quanwen.tw" });
  const send = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const { ensureClosedReady } = await import("./closed-ready");
  expect(await ensureClosedReady()).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not queue 500 callers behind a stuck direct visit and cancels it once ready", async () => {
  vi.stubGlobal("location", { origin: "https://quanwen.tw" });
  const cancelled = vi.fn();
  const fetcher = vi.fn()
    .mockImplementationOnce((_: string, {signal}: {signal: AbortSignal}) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => {
        cancelled();
        reject(new Error("cancelled"));
      })))
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const { ensureClosedReady } = await import("./closed-ready");
  const results = Promise.all(Array.from({ length: 500 }, () => ensureClosedReady()));
  await vi.advanceTimersByTimeAsync(1);
  expect(cancelled).toHaveBeenCalledOnce();
  expect((await results).every(Boolean)).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("interrupts cooldown on disconnect and checks again after reconnect", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": "120" } }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  const { ensureClosedReady, closedState, closedRetryAt } = await import("./closed-ready");
  const start = Date.now();
  const pending = ensureClosedReady();
  await vi.advanceTimersByTimeAsync(3000);
  expect(closedState()).toBe("limited");
  expect(closedRetryAt()).toBeGreaterThanOrEqual(start + 120000);
  online.mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
  await vi.advanceTimersByTimeAsync(1);
  expect(closedState()).toBe("offline");
  expect(await pending).toBe(false);
  online.mockReturnValue(true);
  expect(await ensureClosedReady()).toBe(true);
  await vi.advanceTimersByTimeAsync(180000);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("keeps the new connection when an aborted request settles after reconnect", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  let finish!: (result: Response) => void;
  const get = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(r => {finish = r;}))
    .mockResolvedValueOnce(new Response(null, {status:204}));
  vi.stubGlobal("fetch",get);
  const {ensureClosedReady, closedState} = await import("./closed-ready");
  const stale = ensureClosedReady();
  online.mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
  online.mockReturnValue(true);
  const current = ensureClosedReady();
  expect(ensureClosedReady()).toBe(current);
  expect(await current).toBe(true);
  finish(new Response(null, {status:503}));
  expect(await stale).toBe(false);
  expect(closedState()).toBe("ready");
  expect(get).toHaveBeenCalledTimes(2);
});

it("never retries early when the server cooldown exceeds this visit", async () => {
  const get = vi.fn(async () => new Response(null,{status:429, headers:{"retry-after":"900"}}));
  vi.stubGlobal("fetch",get);
  const {ensureClosedReady} = await import("./closed-ready");
  expect(await ensureClosedReady()).toBe(false);
  expect(get).toHaveBeenCalledTimes(1);
});

it("shares a browser cooldown across reloads but always verifies the relay", async () => {
  vi.stubGlobal("location", { origin: "https://quanwen.tw" });
  const send = vi.fn(async (url: string) => new Response(null, {
    status: url.startsWith("https:") ? 429 : 204,
  }));
  vi.stubGlobal("fetch", send);
  for (const elapsed of [0, 10000, 50000]) {
    await vi.advanceTimersByTimeAsync(elapsed);
    vi.resetModules();
    expect(await (await import("./closed-ready")).ensureClosedReady()).toBe(true);
  }
  expect(send.mock.calls.map(([url]) => url.startsWith("https:"))).toEqual([
    true, false, false, true, false,
  ]);
});

it("does not re-wake directly on repeated throttling even without storage", async () => {
  vi.stubGlobal("location", { origin: "https://quanwen.tw" });
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("disabled"); });
  const send = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const task = (await import("./closed-ready")).ensureClosedReady();
  await vi.advanceTimersByTimeAsync(127000);
  expect(await task).toBe(true);
  expect(send.mock.calls.filter(([url]) => url.startsWith("https:"))).toHaveLength(1);
});
