// @vitest-environment node
import { describe, expect, it } from "vitest";

import { upstreamWake } from "./upstream-wake";

// Fixed timestamp on an exact second boundary so date hints round-trip losslessly.
const NOW = 1_700_000_000_000;
const HIBERNATE = "hibernate-rate-limited";

describe("upstreamWake", () => {
  it("returns null when the response is not a Render wake page", () => {
    expect(upstreamWake(200, new Headers({ "content-type": "application/json" }), NOW)).toBeNull();
    expect(upstreamWake(204, new Headers(), NOW)).toBeNull();
    expect(upstreamWake(200, new Headers({ "content-type": "text/htmlish" }), NOW)).toBeNull();
    expect(upstreamWake(401, new Headers({ "content-type": "application/json" }), NOW)).toBeNull();
    expect(upstreamWake(429, new Headers({ "content-type": "application/json", "retry-after": "130" }), NOW)).toBeNull();
  });

  it("falls back to the base delay for html and 5xx responses", () => {
    expect(upstreamWake(200, new Headers({ "content-type": "Text/HTML; charset=utf-8" }), NOW)).toStrictEqual({
      retryAt: NOW + 5_000,
      limited: false,
    });
    expect(upstreamWake(200, new Headers({ "content-type": "application/xhtml+xml" }), NOW)).toStrictEqual({
      retryAt: NOW + 5_000,
      limited: false,
    });
    expect(upstreamWake(503, new Headers({ "content-type": "text/html", "retry-after": "1.5" }), NOW)).toStrictEqual({
      retryAt: NOW + 5_000,
      limited: false,
    });
  });

  it("honours longer retry-after hints", () => {
    expect(upstreamWake(502, new Headers({ "content-type": "text/html", "retry-after": "70" }), NOW)).toStrictEqual({
      retryAt: NOW + 70_000,
      limited: false,
    });
    expect(
      upstreamWake(
        502,
        new Headers({ "content-type": "text/html", "retry-after": new Date(NOW + 70_000).toUTCString() }),
        NOW,
      ),
    ).toStrictEqual({ retryAt: NOW + 70_000, limited: false });
  });

  it("marks hibernated 429 responses as limited", () => {
    expect(
      upstreamWake(429, new Headers({ "content-type": "text/html", "x-render-routing": HIBERNATE }), NOW),
    ).toStrictEqual({ retryAt: NOW + 60_000, limited: true });
    expect(
      upstreamWake(
        429,
        new Headers({ "content-type": "text/html", "x-render-routing": HIBERNATE, "retry-after": "130" }),
        NOW,
      ),
    ).toStrictEqual({ retryAt: NOW + 130_000, limited: true });
    expect(
      upstreamWake(
        429,
        new Headers({ "content-type": "text/html", "x-render-routing": HIBERNATE, "retry-after": "9".repeat(40) }),
        NOW,
      ),
    ).toStrictEqual({ retryAt: NOW + 720_000, limited: true });
  });

  it("keeps the limited flag exclusive to exact 429 hibernate responses", () => {
    expect(
      upstreamWake(429, new Headers({ "content-type": "text/html", "x-render-routing": "Hibernate-Rate-Limited" }), NOW),
    ).toStrictEqual({ retryAt: NOW + 5_000, limited: false });
    expect(
      upstreamWake(503, new Headers({ "content-type": "text/html", "x-render-routing": HIBERNATE }), NOW),
    ).toStrictEqual({ retryAt: NOW + 5_000, limited: false });
  });
});
