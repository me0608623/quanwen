// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { closedRelay } from "./closed-relay";

function access() {
  return new Request("https://quanwen.tw/api/v1/beta/access", {
    method: "POST",
    headers: { origin: "https://quanwen.tw" },
    body: JSON.stringify({ code: "synthetic-fixture-01" }),
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits through a sleeping host without resending the invitation", async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { status: 429 }))
    .mockResolvedValueOnce(new Response("<html>Starting</html>"))
    .mockResolvedValueOnce(Response.json({ status: "ok" }))
    .mockResolvedValueOnce(
      Response.json({ token: "secret-fixture", id: "id", kind: "respondent" }),
    );
  vi.stubGlobal("fetch", fetcher);
  const pending = closedRelay(access());
  await vi.advanceTimersByTimeAsync(12001);
  const result = await pending;
  expect(await result.json()).toEqual({ id: "id", kind: "respondent" });
  expect(result.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  expect(fetcher.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/health",
    "/health",
    "/health",
    "/api/v1/beta/access",
  ]);
  for (const [, init] of fetcher.mock.calls.slice(0, 3)) {
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  }
});
it("fails closed when the API stays unavailable", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetcher);
  const pending = closedRelay(access());
  await vi.advanceTimersByTimeAsync(81000);
  expect((await pending).status).toBe(503);
  expect(fetcher.mock.calls.every(([url]) => url.endsWith("/health"))).toBe(
    true,
  );
});
it.each([401, 429, 503])(
  "returns %i without replaying a rejected access attempt",
  async (status) => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockResolvedValueOnce(new Response(null, { status }));
    vi.stubGlobal("fetch", fetcher);
    expect((await closedRelay(access())).status).toBe(status);
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);
it("does not wake the API for uninvited users requesting survey data", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect(
    (await closedRelay(new Request("https://quanwen.tw/api/v1/tasks"))).status,
  ).toBe(401);
  expect(fetcher).not.toHaveBeenCalled();
});
