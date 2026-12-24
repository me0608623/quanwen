import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoinTarget } from "./coin-target";
const sel = () => screen.getByLabelText("問幣目標") as HTMLSelectElement; const bar = () => screen.getByRole("progressbar").getAttribute("aria-valuenow");
describe("CoinTarget", () => {
  beforeEach(() => localStorage.clear()); afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it("switches target, persists and caps when reached", () => {
    const { container, rerender } = render(<CoinTarget member="m1" balance={0} />);
    expect(bar()).toBe("0"); expect(container.textContent).toContain("還差 100 問幣");
    fireEvent.change(sel(), { target: { value: "500" } }); expect(localStorage.getItem("qw:coin-target:m1")).toBe("500");
    expect(container.textContent).toContain("還差 500 問幣"); rerender(<CoinTarget member="m2" balance={3000} />);
    expect(container.textContent).toContain("已達標"); expect(bar()).toBe("100");
  });
  it("resets on member switch and ignores invalid stored value", () => {
    localStorage.setItem("qw:coin-target:a", "1000"); localStorage.setItem("qw:coin-target:b", "abc");
    const { rerender } = render(<CoinTarget member="a" balance={0} />);
    expect(sel().value).toBe("1000"); rerender(<CoinTarget member="b" balance={0} />); expect(sel().value).toBe("100");
  });
  it("renders null for invalid props and tolerates blocked storage", () => {
    const { container, rerender } = render(<CoinTarget member="" balance={0} />);
    rerender(<CoinTarget member="m" balance={-1} />); rerender(<CoinTarget member="m" balance={1.5} />); expect(container.textContent).toBe("");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); }); vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    rerender(<CoinTarget member="m" balance={10} />); expect(container.textContent).toContain("還差 90 問幣");
    fireEvent.change(sel(), { target: { value: "300" } }); expect(container.textContent).toContain("還差 290 問幣");
  });

  it("uses saved target and clamps progress", () => {
    localStorage.setItem("qw:coin-target:m", "300");
    const { container, rerender } = render(<CoinTarget member="m" balance={299} />);
    expect(bar()).toBe("99");
    rerender(<CoinTarget member="m" balance={300} />);
    expect(bar()).toBe("100");
    expect(container.textContent).toContain("已達標");
    rerender(<CoinTarget member="m" balance={301} />);
    expect(bar()).toBe("100");
    rerender(<CoinTarget member="m" balance={0} />);
    expect(bar()).toBe("0");
    expect((sel() as HTMLSelectElement).value).toBe("300");
  });

  it("hides for negative, unsafe, NaN and Infinity balances", () => {
    const { container, rerender } = render(<CoinTarget member="m" balance={1} />);
    expect(container.innerHTML).not.toBe("");
    rerender(<CoinTarget member="m" balance={-1} />);
    expect(container.innerHTML).toBe("");
    rerender(<CoinTarget member="m" balance={2 ** 53} />);
    expect(container.innerHTML).toBe("");
    rerender(<CoinTarget member="m" balance={NaN} />);
    expect(container.innerHTML).toBe("");
    rerender(<CoinTarget member="m" balance={Infinity} />);
    expect(container.innerHTML).toBe("");
  });
});
