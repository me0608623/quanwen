import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CouponCode } from "./coupon-code";

const CODE = "BETA-DEMO-60S";

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("CouponCode", () => {
  it("reveals the demo code then removes it at exact expiry", () => {
    const expiresAt = new Date(Date.now() + 60000).toISOString();
    const { rerender } = render(
      <CouponCode status="active" expiresAt={expiresAt} code={CODE} />,
    );
    fireEvent.click(screen.getByText("顯示示範券碼"));
    expect(screen.getByText(CODE).closest("details")).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(screen.queryByText(CODE)).toBeNull();
    expect(screen.getByText("已到期")).not.toBeNull();
    rerender(<CouponCode status="used" expiresAt={expiresAt} code={CODE} />);
    expect(screen.getByText("已核銷")).not.toBeNull();
    expect(screen.queryByText(CODE)).toBeNull();
  });

  it("allows null expiry, rejects malformed dates and missing codes", () => {
    const { rerender } = render(
      <CouponCode status="active" expiresAt={null} code={CODE} />,
    );
    expect(screen.getByText("顯示示範券碼")).not.toBeNull();
    rerender(<CouponCode status="active" expiresAt="not-a-date" code={CODE} />);
    expect(screen.getByText("已到期")).not.toBeNull();
    expect(screen.queryByText("顯示示範券碼")).toBeNull();
    rerender(<CouponCode status="active" expiresAt={null} code={null} />);
    expect(screen.getByText("尚無券碼")).not.toBeNull();
  });
});
