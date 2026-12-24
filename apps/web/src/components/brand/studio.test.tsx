import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Studio } from "./studio";
import { ledger, sampleLedger, summarize } from "./outcomes";
import { productIds } from "@/lib/brand-pages";
import { catalog, demoIds } from "./catalog";

afterEach(() => {
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});
function start(id: string) {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  history.replaceState(null, "", "/experience#" + id);
  render(<Studio />);
  return fetch;
}
function move(id: string) {
  act(() => {
    history.replaceState(null, "", "/experience#" + id);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const choose = (name: string) =>
  fireEvent.click(screen.getByRole("radio", { name }));
const enter = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name }), {
    target: { value },
  });
it("maps every public product to a working activity without implying live access", () => {
  expect(productIds).toHaveLength(6);
  for (const id of productIds) {
    expect(demoIds).toContain(catalog[id].demo);
    expect(catalog[id].steps.length).toBe(3);
    expect(JSON.stringify(catalog[id])).not.toContain("封測");
  }
});
it("validates edits and retains a draft when changing or resetting another activity", () => {
  const fetch = start("build");
  enter("選項 1", "  ");
  expect(button("開始試填").hasAttribute("disabled")).toBe(true);
  enter("選項 1", "花香");
  click("新增題目");
  enter("題目", "甜度？");
  enter("選項 1", "無糖");
  enter("選項 2", " 無糖 ");
  expect(button("開始試填").hasAttribute("disabled")).toBe(true);
  enter("選項 2", "微糖");
  move("logic");
  click("重設體驗");
  click("確認重設");
  move("build");
  click("開始試填");
  choose("花香");
  click("下一題");
  choose("微糖");
  click("送出試填");
  expect(screen.getByText(/收到 1 份模擬回答/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
it("takes both branches without carrying an answer across paths", () => {
  start("logic");
  choose("有，去過");
  click("依條件跳題");
  choose("服務態度");
  click("確認路徑");
  expect(screen.getByText(/第 1 題 → 第 2 題 → 完成/)).toBeTruthy();
  click("試另一條路徑");
  click("依條件跳題");
  expect(button("確認路徑").hasAttribute("disabled")).toBe(true);
  choose("新品優惠");
  click("確認路徑");
  expect(screen.getByText(/第 1 題 → 第 3 題 → 完成/)).toBeTruthy();
});
it("holds a reciprocal answer until both simulated reviews finish", () => {
  const fetch = start("match");
  choose("閱讀習慣調查");
  click("模擬配對");
  choose("紙本書");
  click("送出回答");
  expect(screen.getByText(/仍鎖定/)).toBeTruthy();
  expect(screen.queryByText("果香明亮")).toBeNull();
  click("模擬對方完成審核");
  expect(screen.getByText("果香明亮")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
it("uses the correct denominators and discloses sample report provenance", () => {
  expect(summarize(0)).toEqual({
    total: 40,
    values: [28, 9, 3],
    shares: [70, 22.5, 7.5],
  });
  const fetch = start("report");
  expect(screen.getByText(/未連線至模型/)).toBeTruthy();
  click("新客");
  expect(screen.getByText(/共 16 份，9 人願意再訪，占 56.3%/)).toBeTruthy();
  click("熟客");
  expect(screen.getByText(/共 24 份，19 人願意再訪，占 79.2%/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects invalid or repeated ledger transitions", () => {
  const l = sampleLedger;
  expect(ledger(l, { type: "exchange" })).toBe(l);
  for (const id of [-1, 0, 1, 2.5, 21])
    expect(ledger(l, { type: "use", id })).toBe(l);
  const issued = ledger(ledger(l, { type: "earn" }), { type: "exchange" });
  expect(ledger(issued, { type: "earn" })).toBe(issued);
  expect(ledger(issued, { type: "exchange" })).toBe(issued);
  const spent = ledger(issued, { type: "use", id: 21 });
  expect(ledger(spent, { type: "use", id: 21 })).toBe(spent);
  expect(spent.used).toHaveLength(6);
});
it("links the earned coupon and store, rejects a second redemption and resets both", () => {
  const fetch = start("rewards");
  expect(screen.getByText(/未來可兌換禮券或商品/).textContent).toContain(
    "領 10 問幣，試換一張咖啡升級券",
  );
  choose("拿鐵");
  click("模擬交卷領問幣");
  expect(screen.getByText(/僅限本頁示範，無法到店使用/)).toBeTruthy();
  click("模擬換券");
  click("取消");
  click("模擬換券");
  click("確認扣除 10 問幣");
  expect(screen.getByText("0 問幣")).toBeTruthy();
  move("merchant");
  enter("示範券碼", "PAPER-22");
  click("查驗券碼");
  expect(screen.getByText(/查無此示範券/)).toBeTruthy();
  click("帶入 PAPER-21");
  click("查驗券碼");
  click("確認核銷");
  expect(screen.getByText("28.6%")).toBeTruthy();
  click("查驗券碼");
  expect(screen.getByText(/無法重複使用/)).toBeTruthy();
  move("rewards");
  expect(screen.getByText("已核銷", { selector: "span" })).toBeTruthy();
  click("重設體驗");
  click("確認重設");
  move("merchant");
  expect(screen.getByText("25%")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});
