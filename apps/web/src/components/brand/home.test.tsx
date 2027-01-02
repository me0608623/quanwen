import { render, fireEvent, screen } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { Showcase, type Stage, distribution } from "./showcase";
import { draftMail, isTopic } from "./information";
import { catalog } from "./catalog";
import { BrandHome } from "./home";
import ContactPage from "@/app/contact/page";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";

afterEach(() => {
  vi.unstubAllGlobals();
});

function Demo() {
  const [stage, go] = useState<Stage>("edit");
  return <Showcase stage={stage} go={go} />;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
it("explains both benefits without a form on the homepage and links directly to the platform", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const { container } = render(<BrandHome />);
  expect(container.textContent).not.toContain("封測");
  expect(screen.getAllByRole("link", { name: /進入平台/ })
    .map((link) => link.getAttribute("href"))).toEqual(["/auth/login", "/auth/login"]);
  expect(container.querySelector('a[href="#join"]')).toBeNull();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
    "讓好問題，遇見對的人。",
  );
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByText("試填問卷")).toBeNull();
  expect(
    screen.getByRole("region", { name: "填答者的收穫" }).textContent,
  ).toContain("未來可用問幣兌換禮券或商品");
  expect(
    screen.getByRole("region", { name: "平台監督" }).textContent,
  ).toContain("申請複核");
  expect(
    screen.getByRole("link", { name: "洽詢企業合作" }).getAttribute("href"),
  ).toBe("#partner");
  expect(fetcher).not.toHaveBeenCalled();
});
it("offers optional details for quality checks, rewards and statistics", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  render(<BrandHome />);
  for (const [link, id] of [
    ["如何媒合", "#stories"],
    ["我想發問卷", "#stories"],
    ["我想填問卷", "#answers"],
    ["看看怎麼發問卷", "/products/create"],
    ["看看問幣怎麼用", "/coins"],
    ["逛逛體驗中心", "/experience"],
  ]) {
    expect(screen.getByRole("link", { name: link }).getAttribute("href")).toBe(
      id,
    );
  }
  for (const [label, copy] of [
    ["防止亂填", "依規則檢查重複交卷"],
    ["代發獎勵", "由平台發放"],
    ["回收統計", "匯出 CSV"],
  ]) {
    const item = screen.getByText(label);
    fireEvent.click(item);
    expect(item.closest("details")?.open).toBe(true);
    expect(item.closest("details")?.textContent).toContain(copy);
  }
});
it("links each question to the relevant product or demo and labels planned integrations", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const { container } = render(<BrandHome />);
  const faq = container.querySelector("#faq")!;
  for (const [name, href] of [
    ["了解外部問卷整合", "/products/external"],
    ["試試互惠配對", "/experience#match"],
    ["看看如何續答", "/products/answer"],
    ["體驗問幣換券", "/experience#rewards"],
    ["看 AI 報告範例", "/experience#report"],
  ]) {
    const link = screen.getByText(name, { selector: "#faq a" });
    fireEvent.click(link.closest("details")!.querySelector("summary")!);
    expect(link.closest("details")?.open).toBe(true);
    expect(link.getAttribute("href")).toBe(href);
  }
  expect(faq.textContent).toMatch(/未來.*Google 表單與 SurveyCake/);
  expect(faq.textContent).toContain("規劃抽獎監督");
  expect(catalog.external.description).toMatch(
    /規劃串接 Google 表單與 SurveyCake/,
  );
  expect(catalog.external.steps[0][1]).toMatch(
    /授權同步.*SurveyCake.*CSV 或 Excel/,
  );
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
const officialEmail = "quanwen.tw@gmail.com";

it.each([ContactPage, PrivacyPage, TermsPage])(
  "shows the official address and links to it on %s",
  (Page) => {
    render(<Page />);
    expect(screen.getByRole("link", { name: officialEmail }).getAttribute("href"))
      .toBe("mailto:" + officialEmail);
  },
);

it("keeps the visitor address in the message and the official address as the recipient", () => {
  render(<ContactPage />);
  const link = screen.getByText("開啟郵件程式");
  expect(link.getAttribute("href")).toBeNull();
  const fill = (label: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill(/姓名/, "訪客");
  fill(/回覆 Email/, "guest@example.com");
  fill(/訊息/, "想了解問卷合作 &cc=other");
  const draft = new URL(link.getAttribute("href")!);
  expect(draft.pathname).toBe(officialEmail);
  expect(draft.searchParams.get("body")).toContain("guest@example.com");
  expect(draft.searchParams.has("cc")).toBe(false);
});

it.each(["contact", "join", "partner"] as const)(
  "addresses the %s draft to the official mailbox",
  (kind) => {
    const link = new URL(draftMail(kind, "操作問題", "", "測試").href);
    expect(link.protocol).toBe("mailto:");
    expect(link.pathname).toBe(officialEmail);
  },
);

it("keeps inquiries inside the editable message, including punctuation", () => {
  expect(isTopic("constructor")).toBe(false);
  expect(isTopic("join")).toBe(true);
  const url = new URL(
    draftMail("partner", "新品測試", "咖啡 #1 & 2", "A+B? &cc=other").href,
  );
  expect(url.searchParams.get("subject")).toContain("企業合作");
  expect(url.searchParams.get("body")).toContain("咖啡 #1 & 2\nA+B? &cc=other");
  expect(url.searchParams.has("cc")).toBe(false);
  const invite = new URL(draftMail("join", "我想填問卷", "", "").href);
  expect(invite.searchParams.get("subject")).toContain("申請加入券問");
  expect(decodeURIComponent(invite.href)).not.toContain("封測");
  expect(invite.searchParams.get("body")).toContain("我想填問卷");
});
