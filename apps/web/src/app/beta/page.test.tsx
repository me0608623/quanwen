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

// Each case shares the connection module. Never rewind its cooldown clock.
let clock = Date.UTC(2026, 0, 1);
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CLOSED_BETA", "1");
  vi.useFakeTimers();
  clock += 3_600_000;
  vi.setSystemTime(clock);
  closedDisconnected();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
});
function mount() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ClosedConnection />
      <Beta />
    </QueryClientProvider>,
  );
}
function enterCode() {
  fireEvent.click(screen.getByText(/已有專屬權限/));
  fireEvent.change(screen.getByLabelText("專屬邀請碼"), {
    target: { value: "local-test-only-respondent-01" },
  });
  const button = screen.getByRole("button", { name: "進入平台" });
  fireEvent.click(button);
  fireEvent.click(button);
}
async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it("keeps the code on the page and submits only once after a long startup", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(null, { status: 202, headers: { "retry-after": "95" } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", send);
  mount();
  enterCode();
  await pass(90000);
  expect(screen.getByText(/這次啟動較久/)).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "確認中…" }).hasAttribute("disabled"),
  ).toBe(true);
  await pass(6000);
  expect(screen.getByText(/邀請碼無效/)).toBeTruthy();
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/beta/connection",
    "/api/v1/beta/connection",
    "/api/v1/beta/access",
  ]);
});

it("reconnects after going online without posting a previously refused action", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  mount();
  enterCode();
  await pass(10);
  expect(screen.getByText(/目前離線/)).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  fireEvent(window, new Event("online"));
  await pass(5);
  expect(screen.getByText(/已恢復連線/)).toBeTruthy();
  expect(screen.queryByText(/目前離線/)).toBeNull();
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    "/api/v1/beta/connection",
  ]);
});
it("does not send an invitation after leaving the waiting page", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  const page = mount();
  enterCode();
  await pass(100);
  page.unmount();
  await pass(6000);
  expect(
    send.mock.calls.every(([url]) => url === "/api/v1/beta/connection"),
  ).toBe(true);
});

function cooldown() {
  return new Response(null, {
    status: 202,
    headers: { "x-qw-wake": "limited", "retry-after": "60" },
  });
}
it("waits for a seven minute cooldown before submitting only once", async () => {
  const send = vi.fn();
  send.mockResolvedValueOnce(
    new Response(null, {
      status: 202,
      headers: { "X-QW-Wake": "limited", "Retry-After": "420" },
    }),
  );
  send
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", send);
  mount();
  enterCode();
  await pass(59000);
  expect(screen.getByText(/限制啟動次數/)).toBeTruthy();
  expect(send).toHaveBeenCalledOnce();
  const demoLink = screen.getByRole('link', { name: '先試用問卷（另開分頁）' });
  expect(demoLink.getAttribute('href')).toBe('/experience');
  expect(demoLink.getAttribute('target')).toBe('_blank');
  expect(demoLink.getAttribute('rel')).toBe('noopener noreferrer');
  await pass(340000);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls.every(([path]) => path.endsWith("/connection"))).toBe(
    true,
  );
  await pass(46000);
  expect(screen.getByText(/邀請碼無效/)).toBeTruthy();
  expect(
    send.mock.calls.filter(([path]) => path.endsWith("/access")),
  ).toHaveLength(1);
});

it("requires manual retry after repeated cooldowns without auto-submitting", async () => {
  const send = vi.fn();
  for (let i = 0; i < 3; i++) send.mockResolvedValueOnce(cooldown());
  send.mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  mount();
  enterCode();
  await pass(130000);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls.every(([path]) => path.endsWith("/connection"))).toBe(
    true,
  );
  const retry = screen.getByRole('button', { name: '重新連線' });
  expect(retry.hasAttribute('disabled')).toBe(true);
  const demoLink = screen.getByRole('link', { name: '先試用問卷（另開分頁）' });
  expect(demoLink.getAttribute('href')).toBe('/experience');
  await pass(65000);
  fireEvent.click(screen.getByRole('button', { name: '重新連線' }));
  await pass(50);
  expect(
    send.mock.calls.filter(([path]) => path.endsWith("/access")),
  ).toHaveLength(0);
  expect(send).toHaveBeenCalledTimes(4);
  expect(send.mock.calls.every(([path]) => path.endsWith("/connection"))).toBe(
    true,
  );
});
it("lets a visitor cancel without releasing their invitation after recovery", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(cooldown())
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  mount();
  enterCode();
  await pass(5000);
  fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
  await pass(100);
  expect(screen.getByText(/已取消等待/)).toBeTruthy();
  await pass(60000);
  expect(send.mock.calls.map(([path]) => path)).toEqual([
    "/api/v1/beta/connection",
    "/api/v1/beta/connection",
  ]);
});

it("keeps manual retry disabled through a long server cooldown without replaying the action", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(null, {
      status: 202, headers: { "retry-after": "900", "x-qw-wake": "limited" },
    }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  render(<QueryClientProvider client={new QueryClient()}>
    <ClosedConnection />
  </QueryClientProvider>);
  await pass(1);
  const retry = screen.getByRole("button", { name: "重新連線" });
  expect(screen.getByText(/可重新連線/)).toBeTruthy();
  expect(retry.hasAttribute("disabled")).toBe(true);
  fireEvent.click(retry);
  await pass(899998);
  expect(retry.hasAttribute("disabled")).toBe(true);
  await pass(2);
  expect(retry.hasAttribute("disabled")).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.click(retry);
  fireEvent.click(retry);
  await pass(2);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "重新連線" })).toBeNull();
});
