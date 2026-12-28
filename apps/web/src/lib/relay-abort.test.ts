// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { closedRelay } from "./closed-relay";

const connectionUrl = "https://example.test/api/v1/beta/connection";

afterEach(() => { vi.unstubAllGlobals(); });

it("returns 503 without probing health when the GET is pre-aborted", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const ctrl = new AbortController();
  ctrl.abort();
  const res = await closedRelay(new Request(connectionUrl, { signal: ctrl.signal }));
  expect(res.status).toBe(503);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(await res.text()).toBe("");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("returns 204 after exactly one anonymous health fetch", async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ status: "ok" }));
  vi.stubGlobal("fetch", fetchMock);
  const res = await closedRelay(new Request(connectionUrl));
  expect(res.status).toBe(204);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
  expect(init?.body).toBeUndefined();
  expect(init?.headers).toBeUndefined();
});
