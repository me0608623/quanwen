import { describe, expect, it } from "vitest";
import { wakeDelay } from "./wake-window";

const NOW = Date.UTC(2024, 0, 15, 12, 0, 0);
const MAX = Number.MAX_SAFE_INTEGER;

describe("wakeDelay", () => {
  it("backs off 60000/75000/90000 by consecutive strikes", () => {
    expect(wakeDelay(1, null, NOW, 0)).toBe(60000);
    expect(wakeDelay(2, null, NOW, 0)).toBe(75000);
    expect(wakeDelay(3, null, NOW, 0)).toBe(90000);
    expect(wakeDelay(4, null, NOW, 0)).toBe(90000);
  });

  it("defaults invalid strikes to 1, floors then clamps valid ones", () => {
    expect(wakeDelay(0, null, NOW, 0)).toBe(60000);
    expect(wakeDelay(-2, null, NOW, 0)).toBe(60000);
    expect(wakeDelay(NaN, null, NOW, 0)).toBe(60000);
    expect(wakeDelay(Infinity, null, NOW, 0)).toBe(60000);
    expect(wakeDelay(0.5, null, NOW, 0)).toBe(60000);
    expect(wakeDelay(2.9, null, NOW, 0)).toBe(75000);
  });

  it("adds floor(3000 * clamp(jitter, 0, 1)); nonfinite jitter adds 0", () => {
    expect(wakeDelay(1, null, NOW, 0.5)).toBe(61500);
    expect(wakeDelay(1, null, NOW, 0.25)).toBe(60750);
    expect(wakeDelay(1, null, NOW, 1)).toBe(63000);
    expect(wakeDelay(1, null, NOW, 5)).toBe(63000);
    expect(wakeDelay(1, null, NOW, -3)).toBe(60000);
    expect(wakeDelay(1, null, NOW, NaN)).toBe(60000);
    expect(wakeDelay(1, null, NOW, Infinity)).toBe(60000);
  });

  it("never returns less than a trimmed integer-seconds Retry-After", () => {
    expect(wakeDelay(1, "300", NOW, 0)).toBe(300000);
    expect(wakeDelay(3, "300", NOW, 0)).toBe(300000);
    expect(wakeDelay(1, "300", NOW, 0.5)).toBe(300000);
    expect(wakeDelay(1, "  120  ", NOW, 0)).toBe(120000);
    expect(wakeDelay(1, "30", NOW, 0)).toBe(60000);
    expect(wakeDelay(4, "120", NOW, 0.5)).toBe(120000);
  });

  it("resolves canonical HTTP UTC dates against now", () => {
    expect(wakeDelay(1, "Mon, 15 Jan 2024 12:10:00 GMT", NOW, 0)).toBe(600000);
    expect(wakeDelay(1, "Mon, 15 Jan 2024 12:00:30 GMT", NOW, 0)).toBe(60000);
  });

  it("saturates huge Retry-After seconds at Number.MAX_SAFE_INTEGER", () => {
    expect(wakeDelay(1, "9007199254740991", NOW, 0)).toBe(MAX);
    expect(wakeDelay(1, "99999999999999999999", NOW, 0)).toBe(MAX);
  });

  it("ignores invalid and past hints", () => {
    for (const bad of ["soon", "", "   ", "12.5", "-5", "1e3", "Wed, 99 Xxx 2024 00:00:00 GMT", "Wed, 21 Oct 2015 07:28:00 PST"]) {
      expect(wakeDelay(2, bad, NOW, 0)).toBe(75000);
    }
    expect(wakeDelay(1, "Mon, 15 Jan 2024 11:59:59 GMT", NOW, 0)).toBe(60000);
    expect(wakeDelay(1, "Sat, 01 Jan 2000 00:00:00 GMT", NOW, 0)).toBe(60000);
  });

  it("is deterministic; never random", () => {
    const once = wakeDelay(2, "90", NOW, 0.5);
    expect(once).toBe(90000);
    expect(wakeDelay(2, "90", NOW, 0.5)).toBe(once);
  });
});
