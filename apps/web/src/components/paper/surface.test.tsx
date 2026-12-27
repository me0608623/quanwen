import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PaperSurface } from "@/app/providers";

let path = "/dashboard";
vi.mock("next/navigation", () => ({ usePathname: () => path }));
vi.mock("@/components/welcome-modal", () => ({ WelcomeModal: () => null }));

afterEach(cleanup);

it("keeps the same focused input and value when a page changes tone", () => {
  const view = () => (
    <PaperSurface>
      <input aria-label="草稿" />
    </PaperSurface>
  );
  const { rerender, container } = render(view());
  const field = screen.getByRole("textbox") as HTMLInputElement;
  field.focus();
  fireEvent.change(field, { target: { value: "合成草稿" } });
  for (const [url, tone] of [
    ["/dashboard", "dashboard"],
    ["/dashboard/surveys/a/stats", "analysis"],
    ["/tasks/a", "response"],
    ["/s/key", "response"],
    ["/auth/login", null],
    ["/", null],
  ] as const) {
    path = url;
    rerender(view());
    expect(
      container.querySelector("#main-content")?.getAttribute("data-tone"),
    ).toBe(tone);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("合成草稿");
  }
});
