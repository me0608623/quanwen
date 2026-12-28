import { describe, expect, it } from "vitest";
import { healthyBody } from "./health-body";
const enc = (s: string) => new TextEncoder().encode(s);
const stream = (chunks: (string | Uint8Array)[], cancel?: () => void) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const x of chunks) c.enqueue(typeof x === "string" ? enc(x) : x);
        c.close();
      },
      cancel,
    }),
  );
describe("healthyBody", () => {
  it("accepts ok with extra fields, split utf8 and exactly 4096 bytes", async () => {
    expect(await healthyBody(stream(['{"status":"ok","extra":[1,2]}']))).toBe(
      true,
    );
    const split = enc('{"status":"ok","n":"é"}');
    expect(
      await healthyBody(stream([split.slice(0, 21), split.slice(21)])),
    ).toBe(true);
    const pad = "a".repeat(4096 - '{"status":"ok","p":""}'.length);
    expect(await healthyBody(stream([`{"status":"ok","p":"${pad}"}`]))).toBe(
      true,
    );
  });
  it("rejects empty, wrong status, malformed json and invalid utf8", async () => {
    for (const bad of [
      "",
      '{"status":"no"}',
      '{"status":1}',
      "[]",
      '{"status":"ok"',
    ])
      expect(await healthyBody(stream([bad]))).toBe(false);
    expect(
      await healthyBody(
        stream([
          new Uint8Array([...enc('{"status":"ok","x":"'), 0xff, ...enc('"}')]),
        ]),
      ),
    ).toBe(false);
  });
  it("rejects oversize and cancels an endless stream", async () => {
    expect(
      await healthyBody(stream([`{"status":"ok","p":"${"a".repeat(5000)}"}`])),
    ).toBe(false);
    let cancelled = false;
    const endless = new Response(
      new ReadableStream({
        pull: (c) => c.enqueue(enc('{"status":"ok"}')),
        cancel: () => {
          cancelled = true;
        },
      }),
    );
    expect(await healthyBody(endless)).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(cancelled).toBe(true);
  });
  it("rejects locked, consumed, failing and misdeclared bodies", async () => {
    const locked = stream(['{"status":"ok"}']);
    locked.body!.getReader();
    const consumed = new Response('{"status":"ok"}');
    await consumed.text();
    const failing = new Response(
      new ReadableStream({
        start(c) {
          c.error(new Error("x"));
        },
      }),
    );
    const misdeclared = ["abc", "-1", "9999"].map(
      (l) =>
        new Response('{"status":"ok"}', { headers: { "content-length": l } }),
    );
    for (const bad of [locked, consumed, failing, ...misdeclared])
      expect(await healthyBody(bad)).toBe(false);
  });
});
