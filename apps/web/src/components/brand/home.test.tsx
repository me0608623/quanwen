import { render, fireEvent, screen } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { Showcase, type Stage, distribution } from "./showcase";
import { draftMail, isTopic } from "./information";
import { BrandHome } from "./home";
import { SUPPORT_EMAIL } from "@/lib/support-email";

afterEach(() => {
  vi.unstubAllGlobals();
});

function Demo() {
  const [stage, go] = useState<Stage>("edit");
  return <Showcase stage={stage} go={go} />;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
it("gives both roles a public demo and keeps the invitation gate separate", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const { container } = render(<BrandHome />);
  expect(container.textContent).not.toContain("封測");
  expect(
    screen
      .getAllByRole("link", { name: "加入券問" })
      .map((link) => link.getAttribute("href")),
  ).toEqual(["#join", "#join"]);
  expect(
    screen.getByRole("link", { name: "進入平台" }).getAttribute("href"),
  ).toBe("https://beta.quanwen.tw/beta");
  expect(button("開始設計")).toBeTruthy();
  expect(button("試填問卷")).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "洽詢企業合作" }).getAttribute("href"),
  ).toBe("#partner");
  expect(fetcher).not.toHaveBeenCalled();
});
it("connects both sides of the story to one working survey", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  render(<BrandHome />);
  const demo = screen.getByRole("region", { name: "互動體驗" });
  demo.scrollIntoView = vi.fn();
  expect(
    screen.getByRole("link", { name: "使用情境" }).getAttribute("href"),
  ).toBe("#stories");
  press("看看逐題統計");
  expect(screen.getByText(/含 20 份範例，共 20 份/)).toBeTruthy();
  press("試填咖啡小調查");
  expect(screen.getAllByRole("radio")).toHaveLength(4);
  expect(demo.scrollIntoView).toHaveBeenCalledTimes(2);
});
it("keeps sample counts separate from edits and only permits one simulated redemption", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(<Demo />);
  const edit = (value: string) =>
    fireEvent.change(screen.getByLabelText("選項 1"), { target: { value } });
  for (const invalid of ["  ", " 其他風味 "]) {
    edit(invalid);
    expect(button("開始試填").hasAttribute("disabled")).toBe(true);
  }
  edit("花香");
  press("開始試填");
  expect(button("下一題").hasAttribute("disabled")).toBe(true);
  for (let i = 0; i < 4; i++) {
    fireEvent.click(screen.getAllByRole("radio")[0]);
    press(i === 3 ? "完成試填" : "下一題");
  }
  expect(screen.getByText(/不含原題範例，共 1 份/)).toBeTruthy();
  expect(screen.getByText(/花香.*最多，占 100%/)).toBeTruthy();
  press("第 2 題");
  expect(screen.getByText(/含 20 份範例，共 21 份/)).toBeTruthy();
  press("查看獎勵");
  press("模擬兌換");
  press("先不要");
  press("模擬兌換");
  press("確認扣除 10 問幣");
  expect(screen.getByText("0 問幣")).toBeTruthy();
  press(/體驗填答/);
  press(/問幣換券/);
  expect(screen.queryByRole("button", { name: "模擬兌換" })).toBeNull();
  press("重設體驗");
  expect(screen.getByRole("radio", { name: /果香明亮/ })).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});
it("rounds to tenths and handles an empty edited poll", () => {
  expect(distribution(0, false, 1)).toEqual({
    values: [8, 7, 4, 2],
    total: 21,
    shares: [38.1, 33.3, 19, 9.5],
  });
  expect(distribution(0, true)).toEqual({
    values: [0, 0, 0, 0],
    total: 0,
    shares: [0, 0, 0, 0],
  });
});
it("keeps inquiries inside the editable message, including punctuation", () => {
  expect(isTopic("constructor")).toBe(false);
  expect(isTopic("join")).toBe(true);
  const url = new URL(
    draftMail("partner", "新品測試", "咖啡 #1 & 2", "A+B? &cc=other").href,
  );
  expect(url.protocol).toBe("mailto:");
  expect(url.pathname).toBe(SUPPORT_EMAIL);
  expect(url.searchParams.get("subject")).toContain("企業合作");
  expect(url.searchParams.get("body")).toContain("咖啡 #1 & 2\nA+B? &cc=other");
  expect(url.searchParams.has("cc")).toBe(false);
  const invite = new URL(draftMail("join", "我想填問卷", "", "").href);
  expect(invite.searchParams.get("subject")).toContain("申請加入券問");
  expect(decodeURIComponent(invite.href)).not.toContain("封測");
  expect(invite.searchParams.get("body")).toContain("我想填問卷");
});
