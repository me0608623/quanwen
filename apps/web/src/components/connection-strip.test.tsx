import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionStrip } from "./connection-strip";

afterEach(cleanup);
const base = {
  retryAt: new Date(2026, 0, 1, 2, 35).getTime(),
  clock: <span>01:10</span>,
};

describe("ConnectionStrip", () => {
  it("unavailable cooling blocks retry, toggle only arms, warm retry fires once", () => {
    const onToggle = vi.fn(),
      onRetry = vi.fn();
    const ui = (cooling: boolean, armed = false) => (
      <ConnectionStrip
        {...base}
        state="unavailable"
        cooling={cooling}
        armed={armed}
        onToggle={onToggle}
        onRetry={onRetry}
      />
    );
    const { rerender } = render(ui(true));
    const status = screen.getByRole("status").textContent ?? "";
    expect(status).toMatch(/\d{2}:\d{2}:\d{2} 後可重新連線$/);
    expect(status).not.toContain("01:10");
    const retry = screen.getByRole("button", {
      name: "重新連線",
    }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    fireEvent.click(retry);
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "到時檢查連線" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(ui(true, true));
    expect(screen.getByRole("button", { name: "取消預約檢查" })).toBeTruthy();
    rerender(ui(false));
    expect(screen.queryByRole("button", { name: "到時檢查連線" })).toBeNull();
    expect(screen.queryByRole("button", { name: "取消預約檢查" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新連線" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it("limited keeps clock out of status and links the demo; offline hides it", () => {
    const ui = (state: "limited" | "offline") => (
      <ConnectionStrip
        {...base}
        state={state}
        armed={false}
        cooling={false}
        onToggle={vi.fn()}
        onRetry={vi.fn()}
      />
    );
    const { rerender } = render(ui("limited"));
    const status = screen.getByRole("status").textContent ?? "";
    expect(status).toContain("限制啟動次數");
    expect(status).not.toContain("01:10");
    expect(screen.getByText("01:10")).toBeTruthy();
    const link = screen.getByRole("link", {
      name: "先試用問卷（另開分頁）",
    }) as HTMLAnchorElement;
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    rerender(ui("offline"));
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "目前離線，網路恢復後會再檢查。",
    );
  });
});
