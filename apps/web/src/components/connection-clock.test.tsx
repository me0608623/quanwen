import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionClock } from "./connection-clock";
let now: number;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  now = Date.now();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const text = (deadline: number) =>
  render(<ConnectionClock deadline={deadline} />).container.textContent ?? "";
it("renders remaining MM:SS rounded up", () => {
  expect(text(now + 65_000)).toContain("01:05");
  expect(text(now + 1)).toContain("00:01");
});
it("renders nothing when expired or nonfinite", () => {
  expect(text(now)).toBe("");
  expect(text(NaN)).toBe("");
});
it("renders 99+ 分鐘 above 99 minutes", () => {
  expect(text(now + 7_200_000)).toContain("99+ 分鐘");
});
it("keeps one timer, replaces it on deadline change, clears it on unmount", () => {
  const { container, rerender } = render(
    <ConnectionClock deadline={now + 65_000} />,
  );
  expect(vi.getTimerCount()).toBe(1);
  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(container.textContent).toContain("01:04");
  rerender(<ConnectionClock deadline={now + 5_000} />);
  expect(container.textContent).toContain("00:04");
  expect(vi.getTimerCount()).toBe(1);
  act(() => {
    vi.advanceTimersByTime(4_000);
  });
  expect(container.textContent).toBe("");
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
});
