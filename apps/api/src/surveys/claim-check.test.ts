import { describe, expect, it } from "vitest";
import { cautiousClaim } from "./claim-check";

describe("cautiousClaim", () => {
  it("rejects direct causal attribution", () => {
    expect(cautiousClaim("A 導致 B", false)).toBe(false);
    expect(cautiousClaim("A causes B", false)).toBe(false);
    expect(cautiousClaim("這提升了轉換率", false)).toBe(false);
  });

  it("rejects unsupported significance in correlation mode", () => {
    expect(cautiousClaim("兩者相關且顯著", true)).toBe(false);
    expect(cautiousClaim("significant correlation, p < 0.05", true)).toBe(false);
  });

  it("allows safe caveats", () => {
    expect(cautiousClaim("無法證明 A 導致 B", false)).toBe(true);
    expect(cautiousClaim("資料僅供參考", false)).toBe(true);
  });

  it("allows ordinary descriptions", () => {
    expect(cautiousClaim("係數為 0.3,呈正相關", true)).toBe(true);
    expect(cautiousClaim("the coefficient is 0.3", true)).toBe(true);
  });

  it("allows p-value outside correlation mode", () => {
    expect(cautiousClaim("p 值為 0.2", false)).toBe(true);
  });

  it("rejects fake negation followed by causal claim", () => {
    expect(cautiousClaim("無法證明因果。A 導致 B。", false)).toBe(false);
  });
});

it('distinguishes sample caveats from later population claims', () => {
  expect(cautiousClaim('此樣本不能代表全體消費者。',false)).toBe(true);
  expect(cautiousClaim('不能代表全體，但結果可推論至所有人。',false)).toBe(false);
  expect(cautiousClaim('A 导致 B。',false)).toBe(false);
  expect(cautiousClaim('結果显著，Ｐ ≤ .05',true)).toBe(false);
});
