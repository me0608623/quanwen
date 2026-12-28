import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClosedConnection } from "@/components/closed-connection";
import { closedDisconnected } from "@/lib/closed-ready";
import Beta from "./page";

vi.mock("@/components/promotions/merchant", () => ({ Merchant: () => null }));
vi.mock("@/hooks/use-wallet", () => ({ useMyCoupons: () => ({ data: [] }) }));

let base = Date.UTC(2026, 3, 1);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime((base += 3600000));
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
  vi.spyOn(Math, "random").mockReturnValue(0);
  closedDisconnected();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  localStorage.clear();
});
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
async function blocked() {
  const send = vi.fn();
  for (const seconds of [60, 75, 90])
    send.mockResolvedValueOnce(
      new Response(null, {
        status: 202,
        headers: { "X-QW-Wake": "limited", "Retry-After": String(seconds) },
      }),
    );
  send.mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ClosedConnection />
      <Beta />
    </QueryClientProvider>,
  );
  await pass(0);
  const fill = screen.getByRole("button", { name: "我想填問卷" });
  fireEvent.click(fill);
  expect(fill.dataset.pending).toBe("true");
  await pass(135001);
  expect(screen.getByText(/這次請求未送出/)).toBeTruthy();
  expect(screen.getByText("01:30")).toBeTruthy();
  expect(fill.dataset.pending).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(3);
  return send;
}

it("checks when the selected window expires without replaying a guest access", async () => {
  const send = await blocked();
  fireEvent.click(screen.getByRole("button", { name: "到時檢查連線" }));
  await pass(89998);
  expect(send).toHaveBeenCalledTimes(3);
  await pass(2);
  expect(send).toHaveBeenCalledTimes(4);
  expect(
    send.mock.calls.every(([path]) => path === "/api/v1/beta/connection"),
  ).toBe(true);
  expect(screen.getByText(/已恢復連線/)).toBeTruthy();
  await pass(240000);
  expect(send).toHaveBeenCalledTimes(4);
});
it("clears a scheduled check on cancel", async () => {
  const send = await blocked();
  fireEvent.click(screen.getByRole("button", { name: "到時檢查連線" }));
  fireEvent.click(screen.getByRole("button", { name: "取消預約檢查" }));
  await pass(100000);
  expect(send).toHaveBeenCalledTimes(3);
  expect(
    screen.getByRole("button", { name: "重新連線" }).hasAttribute("disabled"),
  ).toBe(false);
});
