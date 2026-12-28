// The API accepts 4 KiB. Enforce that same limit even on streamed requests,
// before a public request can wake Render. Keep the original bytes for forwarding.
const limit = 4096;

export async function readPublicJson(request: Request) {
  const { body, signal, headers } = request;
  const length = headers.get("content-length");
  if (!body || body.locked || request.bodyUsed || signal.aborted) return null;
  if ((headers.get("content-encoding") ?? "identity").toLowerCase() !== "identity")
    return null;
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))
    return null;

  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const bytes = new Uint8Array(limit);
    let used = 0;
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.byteLength > limit - used) {
        cancel();
        return null;
      }
      bytes.set(value, used);
      used += value.byteLength;
    }
    if (signal.aborted || (length !== null && used !== Number(length))) return null;
    const payload = bytes.subarray(0, used);
    const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload));
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return { bytes: payload, data };
  } catch {
    return null;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
