import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { GuestChoices } from "./guest-choices";

afterEach(cleanup);
const btn = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

it("shows pending feedback only on the matching choice and normal actions otherwise", () => {
  const enter = vi.fn();
  const { rerender } = render(
    <GuestChoices busy={true} pending="surveyor" enter={enter} />,
  );
  for (const name of ["我想發問卷", "我想填問卷"])
    expect(btn(name).disabled).toBe(true);
  expect(btn("我想發問卷").getAttribute("data-pending")).toBe("true");
  expect(screen.getByText("前往問卷管理…")).toBeTruthy();
  expect(btn("我想填問卷").getAttribute("data-pending")).toBeNull();
  expect(screen.queryByText("前往填答清單…")).toBeNull();
  rerender(<GuestChoices busy={true} pending="respondent" enter={enter} />);
  expect(btn("我想填問卷").getAttribute("data-pending")).toBe("true");
  expect(screen.getByText("前往填答清單…")).toBeTruthy();
  expect(btn("我想發問卷").getAttribute("data-pending")).toBeNull();
  expect(screen.queryByText("前往問卷管理…")).toBeNull();
  for (const [busy, pending] of [
    [true, "invite"],
    [false, "respondent"],
  ] as const) {
    rerender(<GuestChoices busy={busy} pending={pending} enter={enter} />);
    expect(screen.getByText("開始建立")).toBeTruthy();
    expect(screen.getByText("開始填寫")).toBeTruthy();
    expect(document.querySelector('[data-pending="true"]')).toBeNull();
  }
});
