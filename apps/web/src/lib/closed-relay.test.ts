// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { closedOrigin } from "./closed-origin";
let closedRelay: typeof import("./closed-relay").closedRelay;
beforeEach(async () => {
  vi.resetModules();
  ({ closedRelay } = await import("./closed-relay"));
});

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

function readiness() {
  return new Request(
    "https://beta.quanwen.tw/api/v1/beta/connection?ignore=1",
    {
      headers: { cookie: "qw_closed=private", authorization: "Bearer test" },
    },
  );
}
it("coalesces 65 callers, forwards no credentials, honors backoff and refreshes", async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response("cold", { status: 429, headers: { "retry-after": "20" } }),
    )
    .mockResolvedValueOnce(Response.json({ status: "ok", env: "private" }));
  vi.stubGlobal("fetch", fetcher);
  const first = await Promise.all(
    Array.from({ length: 65 }, () => closedRelay(readiness())),
  );
  expect(
    first.every(
      (r) => r.status === 202 && r.headers.get("retry-after") === "20",
    ),
  ).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe(
    closedOrigin() + "/health",
  );
  expect(fetcher.mock.calls[0][1].headers).toBeUndefined();
  await vi.advanceTimersByTimeAsync(19000);
  expect((await closedRelay(readiness())).status).toBe(202);
  await vi.advanceTimersByTimeAsync(1000);
  const ready = await closedRelay(readiness());
  expect(ready.status).toBe(204);
  expect(await ready.text()).toBe("");
  expect(ready.headers.get("cache-control")).toContain("no-store");
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it.each(["tasks/id/submit", "promotions/merchant/redeem", "beta/feedback"])(
  "never returns a wake page as a receipt for %s",
  async (path) => {
    const fetcher = vi.fn().mockResolvedValueOnce(
      new Response("<html>Waking</html>", {
        headers: { "content-type": "text/html" },
      }),
    );
    vi.stubGlobal("fetch", fetcher);
    const res = await closedRelay(
      new Request("https://beta.quanwen.tw/api/v1/" + path, {
        method: "POST",
        headers: {
          origin: "https://beta.quanwen.tw",
          cookie: "qw_closed=fixture",
        },
        body: "{}",
      }),
    );
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("html");
    expect(fetcher).toHaveBeenCalledOnce();
  },
);
it("never forwards an invitation abandoned while waiting", async () => {
  const controller = new AbortController();
  const fetcher = vi.fn().mockImplementationOnce(async () => {
    controller.abort();
    return Response.json({ status: "ok" });
  });
  vi.stubGlobal("fetch", fetcher);
  expect(
    (await closedRelay(new Request(access(), { signal: controller.signal })))
      .status,
  ).toBe(503);
  expect(fetcher).toHaveBeenCalledOnce();
});
it("shares the Render hibernation cooldown and reports only a safe retry hint", async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response("limited", {
        status: 429,
        headers: { "x-render-routing": "hibernate-rate-limited" },
      }),
    )
    .mockResolvedValueOnce(Response.json({ status: "ok" }));
  vi.stubGlobal("fetch", fetcher);
  const res = await closedRelay(readiness());
  expect(res.headers.get("x-qw-wake")).toBe("limited");
  expect(res.headers.get("retry-after")).toBe("60");
  expect(await res.text()).toBe("");
  await vi.advanceTimersByTimeAsync(59000);
  expect((await closedRelay(readiness())).headers.get("retry-after")).toBe("1");
  expect(fetcher).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect((await closedRelay(readiness())).status).toBe(204);
});
it("only forwards same-origin public intake posts and never forwards a session on them", async () => {
  const fetcher = vi.fn(async () => Response.json({ status: "ok" }));
  vi.stubGlobal("fetch", fetcher);
  const start = (path: string, origin = "https://quanwen.tw") =>
    closedRelay(
      new Request("https://quanwen.tw/api/v1/beta/" + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          cookie: "qw_closed=private",
        },
        body: "{}",
      }),
    );
  expect((await start("progress", "https://elsewhere.invalid")).status).toBe(
    403,
  );
  expect((await start("inquiries")).status).toBe(200);
  expect((await start("progress")).status).toBe(200);
  for (const args of fetcher.mock.calls as unknown as [string, RequestInit][]) {
    expect(new Headers(args[1].headers).has("authorization")).toBe(false);
  }
  for (const path of [
    "inbox",
    "process",
    "inquiries?extra=1",
    "progress/list",
  ]) {
    expect(
      (
        await closedRelay(
          new Request("https://quanwen.tw/api/v1/beta/" + path, {
            method: "POST",
            headers: { origin: "https://quanwen.tw" },
          }),
        )
      ).status,
    ).toBe(401);
  }
});

function guestRequest(
  body: unknown,
  origin = "https://quanwen.tw",
  cookie = "",
) {
  return new Request("https://quanwen.tw/api/v1/beta/access", {
    method: "POST",
    headers: {
      origin,
      cookie,
      "content-type": "application/json",
      "x-qw-guest": "a".repeat(64),
    },
    body: JSON.stringify(body),
  });
}

it("only accepts a single public role from the same origin", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  for (const data of [
    { guest: "owner" },
    { guest: "merchant" },
    { guest: "surveyor", code: "other" },
  ]) {
    expect((await closedRelay(guestRequest(data))).status).toBe(400);
  }
  expect(
    (
      await closedRelay(
        guestRequest({ guest: "respondent" }, "https://example.org"),
      )
    ).status,
  ).toBe(403);
  expect(send).not.toHaveBeenCalled();
});

it("keeps guest credentials in host-only HTTP-only cookies and clears both roles on exit", async () => {
  const key = "b".repeat(64);
  const data = { guest: "respondent" };
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ status: "ok" }))
    .mockResolvedValueOnce(
      Response.json({
        kind: data.guest,
        id: "id",
        guestKey: key,
        token: "fixture",
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ kind: data.guest, id: "id", token: "fixture" }),
    );
  vi.stubGlobal("fetch", send);
  const first = await closedRelay(guestRequest(data));
  expect(await first.json()).toEqual({ kind: data.guest, id: "id" });
  expect(send.mock.calls[1][1].headers.has("x-qw-guest")).toBe(false);
  const cookie = "__Host-qw_guest_respondent=" + key;
  expect(first.headers.get("set-cookie")).toContain(cookie);
  const credential = first.headers.getSetCookie().find(value => value.startsWith(cookie));
  expect(credential).toContain("HttpOnly");
  expect(credential).toContain("Secure");
  expect(credential).toContain("SameSite=lax");
  expect(credential).not.toContain("Domain=");
  const second = await closedRelay(guestRequest(data, undefined, cookie));
  expect(send.mock.calls[2][1].headers.get("x-qw-guest")).toBe(key);
  expect(second.status).toBe(200);
  const exit = await closedRelay(
    new Request("https://quanwen.tw/api/v1/beta/end", {
      method: "POST",
      headers: { origin: "https://quanwen.tw", cookie },
    }),
  );
  for (const kind of ["respondent", "surveyor"]) {
    expect(exit.headers.getSetCookie().find(value => value.startsWith("__Host-qw_guest_" + kind + "=;"))).toContain("Max-Age=0");
  }
});

it("backs off consecutive Render limits, respects longer hints and resets after readiness", async () => {
  vi.useFakeTimers();
  const limited = (hint = "1") => new Response(null, {
    status: 429,
    headers: { "x-render-routing": "hibernate-rate-limited", "retry-after": hint },
  });
  const send = vi.fn()
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(limited("420"))
    .mockResolvedValueOnce(Response.json({ status: "ok" }))
    .mockResolvedValueOnce(limited());
  vi.stubGlobal("fetch", send);
  for (const seconds of [60, 75, 90, 420]) {
    const results = await Promise.all([closedRelay(readiness()), closedRelay(readiness())]);
    for (const result of results) expect(result.headers.get("retry-after")).toBe(String(seconds));
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  }
  expect((await closedRelay(readiness())).status).toBe(204);
  await vi.advanceTimersByTimeAsync(12000);
  expect((await closedRelay(readiness())).headers.get("retry-after")).toBe("60");
  expect(send).toHaveBeenCalledTimes(6);
});

it("returns long cooldowns to older clients without queuing request bodies", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValue(new Response(null, {
    status: 429,
    headers: { "x-render-routing": "hibernate-rate-limited", "retry-after": "130" },
  }));
  vi.stubGlobal("fetch", fetcher);
  const pending = closedRelay(access());
  await vi.advanceTimersByTimeAsync(1);
  const result = await pending;
  expect(result.status).toBe(503);
  expect(result.headers.get("retry-after")).toBe("130");
  expect(result.headers.get("x-qw-wake")).toBe("limited");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][0]).toMatch(/\/health$/);
  expect(fetcher.mock.calls[0][1].body).toBeUndefined();
});

it("does not cancel a shared probe when an individual request is abandoned", async () => {
  vi.useFakeTimers();
  let finish!: (response: Response) => void;
  const shared = new Promise<Response>((resolve) => { finish = resolve; });
  const fetcher = vi.fn().mockReturnValueOnce(shared);
  vi.stubGlobal("fetch", fetcher);
  const client = new AbortController();
  const abandoned = closedRelay(new Request(access(), { signal: client.signal }));
  await vi.advanceTimersByTimeAsync(1);
  expect(fetcher).toHaveBeenCalledOnce();
  const other = closedRelay(readiness());
  client.abort();
  expect((await abandoned).status).toBe(503);
  finish(Response.json({ status: "ok" }));
  expect((await other).status).toBe(204);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([true, false])("shares only provider hibernation from a forwarded operation (routing=%s)", async (routing) => {
  vi.useFakeTimers();
  const headers = new Headers({ "retry-after": "130" });
  if (routing) headers.set("x-render-routing", "hibernate-rate-limited");
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({}, { status: 429, headers }))
    .mockImplementation(async () => Response.json({ status: "ok" }));
  vi.stubGlobal("fetch", fetcher);
  const feedback = () => new Request("https://sample.invalid/api/v1/beta/feedback", {
    method: "POST",
    headers: { origin: "https://sample.invalid", cookie: "qw_closed=fixture" },
    body: "{}",
  });
  expect((await closedRelay(feedback())).status).toBe(routing ? 503 : 429);
  const health = await closedRelay(readiness());
  expect(health.status).toBe(routing ? 202 : 204);
  if (routing) {
    expect(health.headers.get("x-qw-wake")).toBe("limited");
    expect(health.headers.get("retry-after")).toBe("130");
    await vi.advanceTimersByTimeAsync(129999);
    const blocked = await closedRelay(feedback());
    expect(blocked.status).toBe(503);
    expect(blocked.headers.get("retry-after")).toBe("1");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await closedRelay(readiness())).status).toBe(204);
  }
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toMatch(/\/health$/);
});

it.each(["access", "inquiries", "progress"])(
  "rejects oversized UTF-8 JSON on %s before waking the service without a length header",
  async (path) => {
    const fetcher = vi.fn(async () => Response.json({ status: "ok" }));
    vi.stubGlobal("fetch", fetcher);
    const request = new Request("https://quanwen.tw/api/v1/beta/" + path, {
      method: "POST",
      headers: { origin: "https://quanwen.tw", "content-type": "application/json" },
      body: JSON.stringify({ message: "問".repeat(1400) }),
    });
    expect(request.headers.has("content-length")).toBe(false);
    expect((await closedRelay(request)).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("forwards the exact bytes of a public JSON object once, after the probe", async () => {
  const body = '  {"message":"測試"}\n';
  const fetcher = vi.fn(async (...args: [string, RequestInit]) =>
    Response.json({ status: "ok", method: args[1].method }),
  );
  vi.stubGlobal("fetch", fetcher);
  const response = await closedRelay(new Request("https://quanwen.tw/api/v1/beta/inquiries", {
    method: "POST",
    headers: { origin: "https://quanwen.tw", "content-type": "application/json" },
    body,
  }));
  expect(response.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][1].body).toBeUndefined();
  expect(await new Response(fetcher.mock.calls[1][1].body).text()).toBe(body);
});

it.each([
  { payload: "[]", length: "2" },
  { payload: "{}", length: "1" },
  { payload: "{}", length: "2e0" },
  { payload: "{}", length: "-2" },
  { payload: "null", length: "4" },
])("rejects ambiguous public input without contacting Render", async ({ payload, length }) => {
  const fetcher = vi.fn(async () => Response.json({ status: "ok" }));
  vi.stubGlobal("fetch", fetcher);
  const request = new Request("https://quanwen.tw/api/v1/beta/progress", {
    method: "POST",
    headers: {
      origin: "https://quanwen.tw",
      "content-type": "application/json",
      "content-length": length,
    },
    body: payload,
  });
  expect((await closedRelay(request)).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

it("replays the measured three silent limits with a single 37.728s wake and no user payload", async () => {
  vi.useFakeTimers();
  const started = Date.now();
  const send = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => {
    if (send.mock.calls.length <= 3) {
      return new Response(null, {
        status: 429,
        headers: { "x-render-routing": "hibernate-rate-limited" },
      });
    }
    await new Promise<void>(resolve => setTimeout(resolve, 37728));
    return Response.json({ status: "ok" });
  });
  vi.stubGlobal("fetch", send);
  for (const [i, seconds] of [60, 75, 90].entries()) {
    const res = await closedRelay(readiness());
    expect(res.status).toBe(202);
    expect(res.headers.get("retry-after")).toBe(String(seconds));
    await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
    expect((await closedRelay(readiness())).status).toBe(202);
    expect(send).toHaveBeenCalledTimes(i + 1);
    await vi.advanceTimersByTimeAsync(1);
  }
  const joined = Promise.all([closedRelay(readiness()), closedRelay(readiness())]);
  await vi.advanceTimersByTimeAsync(37728);
  expect((await joined).map(r => r.status)).toEqual([204, 204]);
  expect(Date.now() - started).toBe(262728);
  expect(send).toHaveBeenCalledTimes(4);
  for (const [url, init] of send.mock.calls) {
    expect(new URL(url).pathname).toBe("/health");
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
  }
});
