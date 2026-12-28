// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { closedOrigin } from "./closed-origin";

const candidate = "https://api--quanwen-api--unit.sg.code.run";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("./closed-origin");
  vi.resetModules();
});

it("rejects credentials, separators and untrusted aliases before any request", () => {
  for (const value of [
    candidate.replace("https://", "https://example@"),
    candidate + "#frag",
    candidate + "\n",
    candidate + ".outside.test",
    candidate.replace("unit", "unit%2f"),
    candidate + "/../health",
  ])
    expect(() => closedOrigin(value)).toThrow();
});

it("uses the pinned host for both checks and single writes with no cross-host replay", async () => {
  vi.doMock("./closed-origin", () => ({
    closedOrigin: () => candidate,
    NORTHFLANK_PIN: candidate,
  }));
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("QW_LOCAL_TEST", "1");
  const { closedRelay } = await import("./closed-relay");
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ status: "ok" }))
    .mockRejectedValueOnce(new Error("upstream response uncertain"));
  vi.stubGlobal("fetch", send);
  const req = new Request("https://quanwen.tw/api/v1/beta/access", {
    method: "POST",
    headers: {
      origin: "https://quanwen.tw",
      "content-type": "application/json",
      "x-forwarded-host": "example.invalid",
    },
    body: JSON.stringify({ guest: "respondent" }),
  });
  expect((await closedRelay(req)).status).toBe(503);
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    candidate + "/health",
    candidate + "/api/v1/beta/access",
  ]);
  expect(send.mock.calls[0][1].headers).toBeUndefined();
  expect(send.mock.calls[1][1].headers.has("x-forwarded-host")).toBe(false);
  expect(send.mock.calls[1][1].redirect).toBe("error");
});
