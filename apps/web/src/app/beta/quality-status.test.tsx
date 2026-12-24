import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QualityStatus, type QualityData, type Score } from "./quality-status";

const score = (o: Partial<Score> = {}): Score => ({ n: 10, precision: 0.5, recall: 0, f1: null, falsePositive: 0, miss: null, coverage: 1, ...o });
const data = (o: Partial<QualityData> = {}): QualityData => ({ total: 40, common: 40, comparison: [{ ...score(), name: "Model-X" }], blind: score(), reviewed: score({ n: 4 }), pending: 2, resolved: 1, eligible: true, ...o });
const text = (o: Partial<QualityData> = {}): string => render(<QualityStatus data={data(o)} />).container.textContent ?? "";
const has = (t: string, ...ss: string[]) => ss.forEach((s) => expect(t).toContain(s));

describe("QualityStatus", () => {
  it("formats ratios with one decimal, em dash for nulls, and shared case count", () => {
    has(text(), "獨立合成驗證（與評估相同案例）40/40", "50.0%", "0.0%", "100.0%", "—", "Model-X", "人工盲評");
  });
  it("hides 近30天人工複核 below 5 samples and shows appeals", () => {
    expect(text()).not.toContain("近30天人工複核"); has(text({ reviewed: score({ n: 5 }) }), "近30天人工複核"); has(text(), "申訴待處理 2，已結案 1");
  });
  it("handles null reviewed, empty comparison, small cohort, and distinct eligibility", () => {
    const t = text({ comparison: [], reviewed: null, eligible: false, total: 2, common: 1 }); has(t, "維持人工複核", "獨立合成驗證（與評估相同案例）1/2"); expect(t).not.toContain("Model-X"); expect(t).not.toContain("具備評估資格"); has(text({ eligible: true }), "具備評估資格");
  });
});
