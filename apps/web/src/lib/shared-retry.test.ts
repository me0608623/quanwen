import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedRetry, rememberRetry } from "./shared-retry";

const KEY = "qw.health.retryUntil";
const cleanup = () => {
  vi.restoreAllMocks();
  localStorage.removeItem(KEY);
};
beforeEach(cleanup);
afterEach(cleanup);

describe("sharedRetry", () => {
  it("returns 0 when missing, malformed, noncanonical, expired or over 12min", () => {
    expect(sharedRetry(1000)).toBe(0);
    for (const v of [
      "abc",
      "01000",
      "1e5",
      " 1000",
      "1000.0",
      "+1000",
      "99999999999999999999",
      "1000",
      "721001",
    ]) {
      localStorage.setItem(KEY, v);
      expect(sharedRetry(1000)).toBe(0);
    }
  });
  it("returns valid deadline and 0 when storage access throws", () => {
    localStorage.setItem(KEY, "5000");
    expect(sharedRetry(1000)).toBe(5000);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(sharedRetry(1000)).toBe(0);
  });
});
describe("rememberRetry", () => {
  it("writes exact upper bound; shorter/over-limit values cannot overwrite; expired reads 0", () => {
    rememberRetry(1000, 721000);
    expect(localStorage.getItem(KEY)).toBe("721000");
    expect(sharedRetry(1000)).toBe(721000);
    rememberRetry(1000, 500000);
    rememberRetry(1000, 721001);
    expect(localStorage.getItem(KEY)).toBe("721000");
    expect(sharedRetry(721000)).toBe(0);
  });
  it("skips invalid values and tolerates setItem errors", () => {
    rememberRetry(-1, 5000);
    rememberRetry(1000, 99999999999999999999);
    rememberRetry(1000, 1000);
    expect(localStorage.getItem(KEY)).toBeNull();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => rememberRetry(1000, 5000)).not.toThrow();
  });
});
