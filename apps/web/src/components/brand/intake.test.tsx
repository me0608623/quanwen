import { it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { Receipt, Track } from "./intake";
import { Example } from "./coin-example";
vi.mock("@/lib/closed-ready", () => ({
  ensureClosedReady: async () => true,
  closedDisconnected: () => {},
}));
afterEach(() => {
  vi.unstubAllGlobals();
});
it("preserves the original request key on retry and requires a confirmed receipt", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response("<html>Starting</html>"))
    .mockResolvedValueOnce(Response.json({ received: true }));
  vi.stubGlobal("fetch", fetcher);
  render(
    <Receipt
      back={vi.fn()}
      fields={{
        email: "demo@example.invalid",
        kind: "partner",
        company: "測試",
        role: "其他合作需求",
        message: "模擬",
        consent: true,
        website: "",
      }}
    />,
  );
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("確認送出洽詢"));
  fireEvent.click(await screen.findByText("重新送出"));
  expect(await screen.findByText("合作洽詢已收件")).toBeTruthy();
  expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
  expect(fetcher.mock.calls[0][0]).toBe("/api/v1/beta/inquiries");
  fireEvent.click(screen.getByText("查詢進度"));
  const input = screen.getByRole("textbox") as HTMLInputElement;
  expect(input.value.replaceAll("-", "").toLowerCase()).toBe(
    JSON.parse(fetcher.mock.calls[0][1].body).code,
  );
});
it("does not put a lookup code in the URL or display private fields", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(
    Response.json({
      email: "private@example.invalid",
      status: "reviewing",
      updated: "2026-01-03T12:00:00Z",
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const { container } = render(<Track />);
  const button = screen.getByRole("button", { name: "查詢進度" });
  expect(button.hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: Array(4).fill("FF123ABC").join("-") },
  });
  fireEvent.click(button);
  expect(await screen.findByText("處理中")).toBeTruthy();
  expect(container.textContent).not.toContain("private@");
  expect(fetcher.mock.calls[0][0]).toBe("/api/v1/beta/progress");
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    code: "ff123abc".repeat(4),
  });
});
it("changes the illustrative amount without a transaction", () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  render(<Example />);
  fireEvent.change(screen.getByRole("slider"), { target: { value: "7" } });
  expect(screen.getByText("70")).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});
it("does not give a second code for duplicate requests", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({}, { status: 409 })),
  );
  const { container } = render(
    <Receipt
      back={vi.fn()}
      fields={{
        email: "demo@example.invalid",
        kind: "join",
        company: "",
        role: "我想發問卷",
        message: "",
        consent: true,
        website: "",
      }}
    />,
  );
  fireEvent.click(screen.getByText("確認送出申請"));
  expect(await screen.findByText(/請以原查詢碼確認/)).toBeTruthy();
  expect(container.querySelector("code")).toBeNull();
  expect(screen.queryByText("申請已收件")).toBeNull();
});
