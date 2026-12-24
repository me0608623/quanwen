import { describe, expect, it } from "vitest";
import { timeFit } from "./time-fit";

const tasks = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id }));
const mins = (t: { id: string }): number | null => (({ a: 45, b: 10, c: 60, e: 20, f: Infinity }) as Record<string, number | undefined>)[t.id] ?? null;

describe("timeFit", () => {
  it("returns all for zero or invalid budget", () => {
    expect(timeFit(tasks, mins, 0)).toEqual({ fits: tasks, next: null });
    expect(timeFit(tasks, mins, NaN)).toEqual({ fits: tasks, next: null });
  });
  it("skips invalid minutes, preserves order, sets next", () => {
    expect(timeFit(tasks, mins, 50)).toEqual({ fits: [{ id: "a" }, { id: "b" }, { id: "e" }], next: 60 });
  });
  it("includes exact match and nulls next when nothing exceeds", () => {
    expect(timeFit(tasks, mins, 60)).toEqual({ fits: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "e" }], next: null });
  });
});
