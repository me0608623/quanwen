import { expect, it, vi } from "vitest";
import { ensureClosedReady } from "./closed-ready";

vi.mock("./closed-origin", () => ({
  NORTHFLANK_PIN: "https://api--quanwen-api--unit.sg.code.run",
}));

it("skips direct Render visits when a different backend is pinned", async () => {
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
  vi.stubGlobal("location", { origin: "https://quanwen.tw" });
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  try {
    expect(await ensureClosedReady()).toBe(true);
    expect(send.mock.calls.map(([path]) => path)).toEqual([
      "/api/v1/beta/connection",
    ]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
