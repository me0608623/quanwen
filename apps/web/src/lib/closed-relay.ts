import { NextRequest, NextResponse } from "next/server";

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
      { message: status === 401 ? "請重新輸入邀請碼" : "封測服務目前無法連線" },
      { status, headers },
    );
  if (method !== "GET" && request.headers.get("origin") !== origin)
    return error(403);
  const access = pathname === "/api/v1/beta/access" && method === "POST";
  const logout = pathname === "/api/v1/beta/end" && method === "POST";
  const session = new NextRequest(request.url, {
    headers: request.headers,
  }).cookies.get("qw_closed")?.value;
  const opts = {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: !local,
    maxAge: 43200,
  };
  if (logout) {
    const response = NextResponse.json({ ok: true }, { headers });
    for (const key of ["qw_closed", "qw_kind"])
      response.cookies.set(key, "", { ...opts, maxAge: 0 });
    return response;
  }
  if (!access && !session) return error(401);
  const send = new Headers();
  if (!access) send.set("authorization", "Bearer " + session);
  for (const key of ["content-type", "accept", "accept-language"]) {
    const value = request.headers.get(key);
    if (value) send.set(key, value);
  }
  try {
    const upstream = await fetch(base + pathname + search, {
      method,
      headers: send,
      body: method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(90000),
    });
    if (access && upstream.ok) {
      const { token, id, kind } = await upstream.json();
      if (!token || !id || !kind) return error(503);
      const response = NextResponse.json({ id, kind }, { headers });
      response.cookies.set("qw_closed", token, opts);
      response.cookies.set("qw_kind", kind, opts);
      return response;
    }
    if (access) return error(upstream.status === 401 ? 401 : 503);
    for (const key of ["content-type", "content-disposition", "retry-after"]) {
      const value = upstream.headers.get(key);
      if (value) headers.set(key, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return error(503);
  }
}
