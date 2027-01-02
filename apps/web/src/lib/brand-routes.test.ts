// @vitest-environment node
import { NextRequest } from "next/server";
import { expect, it, vi, beforeEach, afterEach } from "vitest";
import { middleware } from "../middleware";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});
const visit = (path: string, host = "quanwen.tw") =>
  middleware(new NextRequest("https://" + host + path));
it.each([
  "/",
  "/privacy", "/terms",
  "/auth/login", "/auth/register",
  "/paper/birds.webp",
  "/about",
  "/trust",
  "/coins",
  "/paper/quanwen-180.png",
  "/manifest.webmanifest",
  "/robots.txt",
  "/sitemap.xml",
])("publishes %s without a rewrite", (path) => {
  expect(visit(path).headers.get("x-middleware-next")).toBe("1");
});
it.each(["/admin", "/beta", "/dashboard", "/shop", "/wallet", "/tasks"])(
  "keeps %s behind sign-in",
  (path) => {
    expect(visit(path).headers.get("location")).toBe("https://quanwen.tw/auth/login");
  },
);
it("routes old links to sign-in, canonicalizes www and routes legal notices", () => {
  expect(visit("/", "www.quanwen.tw").headers.get("location")).toBe(
    "https://quanwen.tw/",
  );
  expect(visit("/", "beta.quanwen.tw").headers.get("location")).toBe(
    "https://quanwen.tw/auth/login",
  );
  expect(visit("/contact").headers.get("location")).toBe(
    "https://quanwen.tw/#contact",
  );
  for (const path of ["/terms", "/privacy"]) {
    expect(visit(path, "www.quanwen.tw").headers.get("location")).toBe("https://quanwen.tw" + path);
  }
  expect(visit("/api/auth").status).toBe(403);
});
it.each(["create", "answer", "exchange", "analysis", "external", "business"])(
  "publishes only known products, including www links: %s",
  (id) => {
    const path = "/products/" + id;
    expect(visit(path).headers.get("x-middleware-next")).toBe("1");
    expect(visit(path, "www.quanwen.tw").headers.get("location")).toBe(
      "https://quanwen.tw" + path,
    );
  },
);
it("opens demos without exposing arbitrary subpaths", () => {
  expect(visit("/experience").headers.get("x-middleware-next")).toBe("1");
  for (const path of [
    "/products/unknown",
    "/experience/admin",
    "/trust/private",
    "/coins/history",
    "/about/team",
    "/products/create/edit",
  ])
    expect(visit(path).headers.get("location")).toBe("https://quanwen.tw/auth/login");
});
