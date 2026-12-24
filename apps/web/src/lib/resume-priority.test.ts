import { describe, expect, it } from "vitest";

import { resumePriority } from "./resume-priority";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = 1700000000000;

type Draft = {
  id: string;
  expiresAt: number;
  answered: number;
  total: number;
  unsynced?: boolean;
};

function makeDraft(
  id: string,
  expiresAt: number,
  answered: number,
  total: number,
  unsynced?: boolean,
): Draft {
  return unsynced === undefined
    ? { id, expiresAt, answered, total }
    : { id, expiresAt, answered, total, unsynced };
}

describe("resumePriority", () => {
  it("returns undefined for empty input", () => {
    expect(resumePriority<Draft>([], NOW)).toBeUndefined();
  });

  it("ignores expired drafts including the exact expiration instant", () => {
    const expired = makeDraft("expired", NOW - 1, 1, 2);
    const boundary = makeDraft("boundary", NOW, 0, 1);

    expect(resumePriority([expired], NOW)).toBeUndefined();
    expect(resumePriority([expired, boundary], NOW)).toBeUndefined();
  });

  it("treats expiry at exactly 2 hours as urgent", () => {
    const at2h = makeDraft("at2h", NOW + 2 * HOUR, 0, 10);
    const later = makeDraft("later", NOW + 4 * HOUR, 10, 10);

    expect(resumePriority([later, at2h], NOW)).toBe(at2h);
  });

  it("picks the earliest expiry within the urgent band", () => {
    const unsynced = makeDraft("unsynced", NOW + 2 * HOUR, 0, 10, true);
    const soonest = makeDraft("soonest", NOW + 0.5 * HOUR, 5, 10);
    const complete = makeDraft("complete", NOW + HOUR, 10, 10);

    expect(resumePriority([unsynced, complete, soonest], NOW)).toBe(soonest);
  });

  it("prefers unsynced drafts outside the urgent band", () => {
    const synced = makeDraft("synced", NOW + 4 * HOUR, 10, 10);
    const unsynced = makeDraft("unsynced", NOW + 6 * HOUR, 1, 10, true);

    expect(resumePriority([synced, unsynced], NOW)).toBe(unsynced);
  });

  it("falls back to progress and sync state outside the urgent window", () => {
    const justPast = makeDraft("justPast", NOW + 2 * HOUR + 1, 0, 10);
    const highProgress = makeDraft("highProgress", NOW + DAY, 10, 10);
    expect(resumePriority([justPast, highProgress], NOW)).toBe(highProgress);

    const synced = makeDraft("synced", NOW + 8 * HOUR, 10, 10);
    const unsynced = makeDraft("unsynced", NOW + DAY, 1, 10, true);
    expect(resumePriority([synced, unsynced], NOW)).toBe(unsynced);
  });

  it("compares completion proportion, not answered count", () => {
    const small = makeDraft("small", NOW + 12 * HOUR, 1, 2);
    const big = makeDraft("big", NOW + 3 * HOUR, 3, 10);

    expect(resumePriority([big, small], NOW)).toBe(small);
  });

  it("breaks proportion ties by earliest expiry, then stable input order", () => {
    const later = makeDraft("later", NOW + 12 * HOUR, 2, 4);
    const sooner = makeDraft("sooner", NOW + 8 * HOUR, 1, 2);
    expect(resumePriority([later, sooner], NOW)).toBe(sooner);

    const first = makeDraft("first", NOW + 8 * HOUR, 1, 2);
    const second = makeDraft("second", NOW + 8 * HOUR, 2, 4);
    expect(resumePriority([first, second], NOW)).toBe(first);
    expect(resumePriority([second, first], NOW)).toBe(second);
  });

  it("ignores invalid drafts", () => {
    const valid = makeDraft("valid", NOW + 4 * HOUR, 0, 1);
    const invalid: Draft[] = [
      makeDraft("", NOW + HOUR, 0, 1),
      makeDraft("nan", NaN, 0, 1),
      makeDraft("inf", Infinity, 0, 1),
      makeDraft("negInf", -Infinity, 0, 1),
      makeDraft("zeroTotal", NOW + HOUR, 0, 0),
      makeDraft("negTotal", NOW + HOUR, 0, -2),
      makeDraft("negAnswered", NOW + HOUR, -1, 2),
      makeDraft("overAnswered", NOW + HOUR, 3, 2),
      makeDraft("fracAnswered", NOW + HOUR, 0.5, 2),
      makeDraft("fracTotal", NOW + HOUR, 0, 1.5),
    ];

    expect(resumePriority(invalid, NOW)).toBeUndefined();
    expect(resumePriority([...invalid, valid], NOW)).toBe(valid);
  });

  it("never mutates or reorders the input", () => {
    const unsynced = makeDraft("unsynced", NOW + 12 * HOUR, 1, 4, true);
    const urgent = makeDraft("urgent", NOW + HOUR, 3, 4);
    const other = makeDraft("other", NOW + DAY, 2, 4);
    const input = [unsynced, urgent, other];
    const order = [...input];

    for (const item of input) {
      Object.freeze(item);
    }
    Object.freeze(input);

    expect(resumePriority(input, NOW)).toBe(urgent);
    expect(input).toEqual(order);
    expect(input[0]).toBe(unsynced);
    expect(input[1]).toBe(urgent);
    expect(input[2]).toBe(other);
  });
});
