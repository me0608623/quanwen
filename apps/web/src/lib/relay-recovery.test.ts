import { afterEach, expect, it, vi } from "vitest";
afterEach(() => {
  vi.resetModules();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
});
function limited(seconds: number) {
  const res = new Response(null, {
    status: 202,
    headers: { "x-qw-wake": "limited", "retry-after": String(seconds) },
  });
  Object.defineProperty(res, "url", {
    value: location.origin + "/api/v1/beta/connection",
  });
  return res;
}
it("shares a verified cooldown after reload, without granting readiness or repeating the probe", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
  const send = vi
    .fn()
    .mockResolvedValueOnce(limited(80))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const first = await import("./closed-ready");
  const blocked = first.ensureClosedReady();
  await vi.advanceTimersByTimeAsync(100);
  window.dispatchEvent(new Event("offline"));
  expect(await blocked).toBe(false);
  vi.resetModules();
  const fresh = await import("./closed-ready");
  expect(await fresh.ensureClosedReady(true)).toBe(false);
  expect(fresh.closedState()).toBe("unavailable");
  await vi.advanceTimersByTimeAsync(79899);
  expect(await fresh.ensureClosedReady(true)).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(await fresh.ensureClosedReady()).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
});
it("scheduled recheck stops after one anonymous GET even on another outage", async () => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
  const send = vi.fn().mockResolvedValueOnce(limited(90));
  vi.stubGlobal("fetch", send);
  const mod = await import("./closed-ready");
  const start = Date.now();
  const task = mod.recheckClosedOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(await task).toBe(false);
  expect(mod.closedRetryAt()).toEqual(start + 90000);
  await vi.advanceTimersByTimeAsync(120000);
  expect(send).toHaveBeenCalledOnce();
});
it("treats a large JSON health page as unavailable, even with a valid success field", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ status: "ok", extra: "a".repeat(4096) })),
  );
  const { checkClosedHealth } = await import("./closed-health");
  expect((await checkClosedHealth("https://over-limit.example")).ready).toBe(
    false,
  );
});

it("respects a longer window learned by another tab during a wait", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
  const send = vi.fn().mockResolvedValueOnce(limited(60));
  vi.stubGlobal("fetch", send);
  const { ensureClosedReady, closedRetryAt } = await import("./closed-ready");
  const task = ensureClosedReady();
  await vi.advanceTimersByTimeAsync(1000);
  const later = Date.now() + 90000;
  localStorage.setItem("qw.health.retryUntil", String(later));
  await vi.advanceTimersByTimeAsync(59000);
  expect(await task).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  expect(closedRetryAt()).toBe(later);
});
