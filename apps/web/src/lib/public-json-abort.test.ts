// @vitest-environment node
import { expect, it, vi } from "vitest";
import { readPublicJson } from "./public-json-body";

it("stops on an abandoned upload even if the source never settles cancellation", async () => {
  const controller = new AbortController();
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const body = new ReadableStream<Uint8Array>({ cancel });
  const req = new Request("https://example.invalid", {
    method: "POST", body, signal: controller.signal, duplex: "half",
  } as RequestInit);
  const result = readPublicJson(req);
  controller.abort();
  expect(await result).toBeNull();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(body.locked).toBe(false);
}, 1500);

it("counts actual bytes and preserves a character split between chunks", async () => {
  const source = JSON.stringify({ x: "測".repeat(1362) }) + "  ";
  const encoded = new TextEncoder().encode(source);
  expect(encoded.byteLength).toBe(4096);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoded.slice(0, 7));
      controller.enqueue(encoded.slice(7));
      controller.close();
    },
  });
  const result = await readPublicJson(new Request("https://example.invalid", {
    method: "POST", body: stream, duplex: "half",
  } as RequestInit));
  expect(result?.bytes).toEqual(encoded);
  expect(result?.data).toEqual(JSON.parse(source));
});

it("drops malformed UTF-8 instead of silently substituting replacement characters", async () => {
  const bytes = new Uint8Array([123,34,120,34,58,34,255,34,125]);
  const request = new Request("https://example.invalid", { method: "POST", body: bytes });
  expect(await readPublicJson(request)).toBeNull();
});
