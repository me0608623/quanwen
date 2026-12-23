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
  "/beta",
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
it.each(["/admin", "/auth/login", "/dashboard", "/shop", "/wallet", "/tasks"])(
  "keeps %s behind invitations",
  (path) => {
    expect(visit(path).headers.get("location")).toBe("https://quanwen.tw/beta");
  },
);
it("keeps beta on its own entrance, canonicalizes www and routes legal notices", () => {
  expect(visit("/", "www.quanwen.tw").headers.get("location")).toBe(
    "https://quanwen.tw/",
  );
  expect(visit("/", "beta.quanwen.tw").headers.get("location")).toBe(
    "https://beta.quanwen.tw/beta",
  );
  expect(visit("/privacy").headers.get("location")).toBe(
    "https://quanwen.tw/#privacy",
  );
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
    expect(visit(path).headers.get("location")).toBe("https://quanwen.tw/beta");
});
