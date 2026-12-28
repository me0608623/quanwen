import { expect, it } from "vitest";
import { validIntakeText } from "./intake-text";

it("keeps multilingual names and multiline business messages readable", () => {
  for (const name of ["測試商店 🧑‍🍳", "Cafe\u0301", "متجر", "Ａ＆Ｂ"]) {
    expect(validIntakeText(name)).toBe(true);
  }
  expect(validIntakeText("")).toBe(false);
  expect(validIntakeText("", true)).toBe(true);
  const lines = "第一行\r\n第二行\t內容";
  expect(validIntakeText(lines)).toBe(false);
  expect(validIntakeText(lines, true)).toBe(true);
});

it("rejects control characters, broken UTF-16 and invisible submissions", () => {
  for (const ch of ["\0", "\u007f", "\u0085", "\u061c", "\u200e", "\u200f",
    "\u2028", "\u2029", "\u202e", "\u2066", "\u2069", "\ud800", "\udfff"]) {
    expect(validIntakeText("甲" + ch + "乙", true)).toBe(false);
  }
  for (const name of [" ", "\u200b", "\u200d", "\ufe0f", " \u2060 "]) {
    expect(validIntakeText(name)).toBe(false);
    expect(validIntakeText(name, true)).toBe(false);
  }
});
