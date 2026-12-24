import { describe, expect, it } from "vitest";
import { flatRating } from "./flat-rating";
const row = (id: string, value: number | null, min = 1, max = 5) => ({ id, min, max, value });
const eight = (v: number | null) => [1, 2, 3, 4, 5, 6, 7, 8].map((i) => row(`u${i}`, v));
describe("flatRating", () => {
  it("needs >=8 distinct identical answers on one scale, not midpoint", () => {
    expect(flatRating(eight(5))).toBe(true);
    expect(flatRating(eight(1))).toBe(true);
    expect(flatRating(eight(3))).toBe(false);
    expect(flatRating(eight(5).slice(0, 7))).toBe(false);
    expect(flatRating([...eight(5).slice(0, 7), row("u8", 2)])).toBe(false);
    expect(flatRating([...eight(5).slice(0, 4), ...eight(5).slice(0, 4)])).toBe(false);
    expect(flatRating([...eight(5), ...eight(5)])).toBe(true);
  });
  it("keeps scale groups separate; contradictions fail closed", () => {
    expect(flatRating([...eight(5).slice(0, 4), ...[1, 2, 3, 4].map((i) => row(`b${i}`, 9, 0, 10))])).toBe(false);
    expect(flatRating([...eight(5), ...[1, 2, 3, 4, 5, 6].map((i) => row(`b${i}`, 9, 0, 10))])).toBe(true);
    expect(flatRating([...eight(5), row("u1", 2)])).toBe(false);
  });
  it("ignores null, empty id, NaN, min>=max, out-of-bounds", () => {
    const junk = [row("", 5), row("n", null), row("x", NaN), row("hi", 9), row("lo", 0), row("eq", 3, 5, 5)];
    expect(flatRating([...eight(5), ...junk])).toBe(true);
    expect(flatRating([...eight(5).slice(0, 7), ...junk])).toBe(false);
  });
});
