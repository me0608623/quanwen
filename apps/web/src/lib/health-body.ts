const LIMIT = 4096;

function cancel(target: { cancel(): Promise<void> }): void {
  target.cancel().catch(() => {});
}

export async function healthyBody(response: Response): Promise<boolean> {
  const { body } = response;
  if (!body || body.locked || response.bodyUsed) return false;
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > LIMIT)) {
    cancel(body);
    return false;
  }
  const reader = body.getReader();
  const bytes = new Uint8Array(LIMIT);
  let chunks = 0;
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Bound work even if an upstream supplies empty chunks.
      if (++chunks > LIMIT || value.byteLength > LIMIT - total) {
        cancel(reader);
        return false;
      }
      bytes.set(value, total);
      total += value.byteLength;
    }
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, total),
      ),
    );
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !Object.prototype.hasOwnProperty.call(parsed, "status")
    )
      return false;
    return (parsed as { status: unknown }).status === "ok";
  } catch {
    return false;
  } finally {
    reader.releaseLock();
  }
}
