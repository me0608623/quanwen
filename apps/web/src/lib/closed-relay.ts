import { NextRequest, NextResponse } from "next/server";

import { checkClosedHealth, forgetClosedHealth } from "./closed-health";

// Compatibility for already-open clients without the short readiness requests.
// This only waits before forwarding a request, never replays it.
async function waitForApi(base: string, client: AbortSignal) {
  const deadline = Date.now() + 70000;
  for (const delay of [0, 4000, 8000, 12000, 16000, 20000]) {
    if (client.aborted || Date.now() + delay >= deadline) break;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (client.aborted || Date.now() >= deadline) break;
    if ((await checkClosedHealth(base)).ready) return true;
  }
  return false;
}

export async function closedRelay(request: Request) {
  const { pathname, search, origin, hostname } = new URL(request.url);
  const local =
    !process.env.VERCEL &&
    process.env.QW_LOCAL_TEST === "1" &&
    ["127.0.0.1", "localhost"].includes(hostname);
  const base = local
    ? "http://127.0.0.63:3461"
    : "https://quanwen-api.onrender.com";
  const method = request.method;
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const error = (status: number) =>
    NextResponse.json(
      { message: status === 401 ? "請重新進入平台" : "平台服務目前無法連線" },
      { status, headers },
    );
  if (method !== "GET" && request.headers.get("origin") !== origin)
    return error(403);
  // The sole public probe returns a status only. It cannot forward a path,
  // query, authorization header or user-provided payload to Render.
  if (method === "GET" && pathname === "/api/v1/beta/connection") {
    const { ready, retryAt, throttled } = await checkClosedHealth(base);
    if (throttled) headers.set("X-QW-Wake", "limited");
    if (!ready)
      headers.set(
        "Retry-After",
        String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))),
      );
    return new Response(null, { status: ready ? 204 : 202, headers });
  }
  const access = pathname === "/api/v1/beta/access" && method === "POST";
  const intake =
    method === "POST" &&
    !search &&
    (pathname === "/api/v1/beta/inquiries" ||
      pathname === "/api/v1/beta/progress");
  if (
    intake &&
    (!/^application\/json(?:$|;)/i.test(
      request.headers.get("content-type") ?? "",
    ) ||
      Number(request.headers.get("content-length")) > 4096)
  )
    return error(400);
  const logout = pathname === "/api/v1/beta/end" && method === "POST";
  const cookies = new NextRequest(request.url, { headers: request.headers })
    .cookies;
  const session = cookies.get("qw_closed")?.value;
  const guestCookie = (kind: string) =>
    (local ? "" : "__Host-") + "qw_guest_" + kind;
  let guest: "surveyor" | "respondent" | undefined;
  if (access) {
    if (search || Number(request.headers.get("content-length")) > 4096)
      return error(400);
    const data = await request
      .clone()
      .json()
      .catch(() => null);
    if (!data || typeof data !== "object" || Array.isArray(data))
      return error(400);
    if ("guest" in data) {
      if (
        Object.keys(data).length !== 1 ||
        (data.guest !== "surveyor" && data.guest !== "respondent")
      )
        return error(400);
      guest = data.guest;
    }
  }
  const opts = {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: !local,
    maxAge: 43200,
  };
  if (logout) {
    const response = NextResponse.json({ ok: true }, { headers });
    for (const key of [
      "qw_closed",
      "qw_kind",
      guestCookie("surveyor"),
      guestCookie("respondent"),
    ])
      response.cookies.set(key, "", { ...opts, maxAge: 0 });
    return response;
  }
  if (!intake && !access && !session) return error(401);
  const send = new Headers();
  const resume = guest && cookies.get(guestCookie(guest))?.value;
  if (resume && /^[a-f0-9]{64}$/.test(resume)) send.set("x-qw-guest", resume);
  if (!intake && !access) send.set("authorization", "Bearer " + session);
  for (const key of ["content-type", "accept", "accept-language"]) {
    const value = request.headers.get(key);
    if (value) send.set(key, value);
  }
  try {
    const entry =
      intake ||
      access ||
      (method === "GET" && pathname === "/api/v1/beta/session");
    if (entry && !(await waitForApi(base, request.signal))) return error(503);
    if (request.signal.aborted) return error(503);
    const upstream = await fetch(base + pathname + search, {
      method,
      headers: send,
      body: method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(entry ? 25000 : 90000),
    });
    // A 200 HTML wake-up page is not a receipt or a successful write.
    if (
      upstream.status >= 500 ||
      upstream.headers.get("content-type")?.includes("text/html") ||
      (upstream.status === 429 && upstream.headers.has("x-render-routing"))
    ) {
      await upstream.body?.cancel().catch(() => undefined);
      forgetClosedHealth(base);
      headers.set("Retry-After", upstream.headers.get("retry-after") || "5");
      return error(503);
    }
    if (access && upstream.ok) {
      const { token, id, kind, guestKey } = await upstream.json();
      if (!token || !id || !kind) return error(503);
      const response = NextResponse.json({ id, kind }, { headers });
      if (guest) {
        if (kind !== guest) return error(503);
        if (guestKey !== undefined) {
          if (typeof guestKey !== "string" || !/^[a-f0-9]{64}$/.test(guestKey))
            return error(503);
          response.cookies.set(guestCookie(guest), guestKey, {
            ...opts,
            maxAge: 14 * 86400,
          });
        } else if (!resume) return error(503);
      }
      response.cookies.set("qw_closed", token, opts);
      response.cookies.set("qw_kind", kind, opts);
      return response;
    }
    if (access) {
      if (upstream.status === 401) return error(401);
      if (upstream.status === 429 && !upstream.headers.has("x-render-routing"))
        return error(429);
      return error(503);
    }
    for (const key of ["content-type", "content-disposition", "retry-after"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    forgetClosedHealth(base);
    return error(503);
  }
}
