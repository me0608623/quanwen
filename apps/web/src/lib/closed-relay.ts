import { closedOrigin } from "./closed-origin";
import { NextRequest, NextResponse } from "next/server";

import { checkClosedHealth, currentClosedThrottle, forgetClosedHealth, noteClosedThrottle } from "./closed-health";
import { matchesTestOrigin } from "./relay-test-origin";
import { upstreamWake } from "./upstream-wake";
import { waitForHealth } from "./wait-for-health";
import { readPublicJson } from "./public-json-body";

function retryHeaders(headers: Headers, retryAt?: number, throttled?: boolean) {
  if (throttled) headers.set("X-QW-Wake", "limited");
  if (retryAt !== undefined && Number.isSafeInteger(retryAt)) {
    headers.set("Retry-After", String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))));
  }
}

export async function closedRelay(request: Request) {
  const url = new URL(request.url);
  const { pathname, search, origin, hostname } = url;
  const local =
    !process.env.VERCEL &&
    process.env.QW_LOCAL_TEST === "1" &&
    ["127.0.0.1", "localhost"].includes(hostname);
  const base = local
    ? "http://127.0.0.63:3461"
    : closedOrigin();
  const method = request.method;
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const error = (status: number) =>
    NextResponse.json(
      { message: status === 401 ? "請重新進入平台" : "平台服務目前無法連線" },
      { status, headers },
    );
  if (method !== "GET") {
    const from = request.headers.get("origin");
    // Next normalizes loopback IPs to localhost. Use the exact Host only
    // for the isolated local test server, never for a deployed origin.
    const sameOrigin = local
      ? matchesTestOrigin(url, request.headers.get("host"), from)
      : from === origin;
    if (!sameOrigin) return error(403);
  }
  // The sole public probe returns a status only. It cannot forward a path,
  // query, authorization header or user-provided payload to Render.
  if (method === "GET" && pathname === "/api/v1/beta/connection") {
    if (request.signal.aborted) return new Response(null, { status: 503, headers });
    const { ready, retryAt, throttled } = await checkClosedHealth(base);
    if (!ready) retryHeaders(headers, retryAt, throttled);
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
    !/^application\/json(?:$|;)/i.test(
      request.headers.get("content-type") ?? "",
    )
  )
    return error(400);
  if (access && search) return error(400);
  // Reject invalid input before any wake request. Reuse the checked bytes
  // for the one upstream write, including when Content-Length was omitted.
  const payload = access || intake ? await readPublicJson(request) : null;
  if ((access || intake) && !payload) return error(400);
  const logout = pathname === "/api/v1/beta/end" && method === "POST";
  const cookies = new NextRequest(request.url, { headers: request.headers })
    .cookies;
  const session = cookies.get("qw_closed")?.value;
  const guestCookie = (kind: string) =>
    (local ? "" : "__Host-") + "qw_guest_" + kind;
  let guest: "surveyor" | "respondent" | undefined;
  if (access && payload) {
    const { data } = payload;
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
  // Only the provider's explicit hibernation signal is worker-wide.
  // Keep ordinary account limits isolated; logout and 401 stay local.
  const blocked = () => {
    const active = currentClosedThrottle(base);
    if (!active) return;
    retryHeaders(headers, active.retryAt, true);
    return error(503);
  };
  const cooldown = blocked();
  if (cooldown) return cooldown;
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
    // Compatibility for open clients. Only the anonymous health check
    // can be retried. A user request is forwarded at most once.
    if (entry) {
      const health = await waitForHealth(() => checkClosedHealth(base), request.signal);
      if (!health.ready) {
        retryHeaders(headers, health.retryAt, health.throttled);
        return error(503);
      }
    }
    if (request.signal.aborted) return error(503);
    const body = method === "GET" ? undefined : (payload?.bytes ?? await request.arrayBuffer());
    if (request.signal.aborted) return error(503);
    // A concurrent request can discover a limit while the body is read.
    const duringRead = blocked();
    if (duringRead) return duringRead;
    const upstream = await fetch(base + pathname + search, {
      method,
      headers: send,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(entry ? 25000 : 90000),
    });
    // A 200 HTML wake-up page is not a receipt or a successful write.
    const wake = upstreamWake(upstream.status, upstream.headers, Date.now());
    if (wake) {
      if (wake.limited) noteClosedThrottle(base, wake.retryAt);
      else forgetClosedHealth(base);
      try { await upstream.body?.cancel(); } catch { /* already closed */ }
      const shared = currentClosedThrottle(base);
      retryHeaders(headers, Math.max(wake.retryAt, shared?.retryAt ?? 0), !!shared || wake.limited);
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
