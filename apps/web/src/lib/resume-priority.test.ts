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

  it("treats expiry at exactly 24 hours as urgent", () => {
    const at24 = makeDraft("at24", NOW + DAY, 0, 10);
    const later = makeDraft("later", NOW + 2 * DAY, 10, 10);

    expect(resumePriority([later, at24], NOW)).toBe(at24);
  });

  it("picks the earliest expiry within the urgent band", () => {
    const unsynced = makeDraft("unsynced", NOW + 20 * HOUR, 0, 10, true);
    const soonest = makeDraft("soonest", NOW + 2 * HOUR, 5, 10);
    const complete = makeDraft("complete", NOW + 10 * HOUR, 10, 10);

    expect(resumePriority([unsynced, complete, soonest], NOW)).toBe(soonest);
  });

  it("prefers unsynced drafts outside the urgent band", () => {
    const synced = makeDraft("synced", NOW + 3 * DAY, 10, 10);
    const unsynced = makeDraft("unsynced", NOW + 5 * DAY, 1, 10, true);

    expect(resumePriority([synced, unsynced], NOW)).toBe(unsynced);
  });

  it("compares completion proportion, not answered count", () => {
    const small = makeDraft("small", NOW + 3 * DAY, 1, 2);
    const big = makeDraft("big", NOW + 2 * DAY, 3, 10);

    expect(resumePriority([big, small], NOW)).toBe(small);
  });

  it("breaks proportion ties by earliest expiry, then stable input order", () => {
    const later = makeDraft("later", NOW + 5 * DAY, 2, 4);
    const sooner = makeDraft("sooner", NOW + 4 * DAY, 1, 2);
    expect(resumePriority([later, sooner], NOW)).toBe(sooner);

    const first = makeDraft("first", NOW + 4 * DAY, 1, 2);
    const second = makeDraft("second", NOW + 4 * DAY, 2, 4);
    expect(resumePriority([first, second], NOW)).toBe(first);
    expect(resumePriority([second, first], NOW)).toBe(second);
  });

  it("ignores invalid drafts", () => {
    const valid = makeDraft("valid", NOW + 3 * DAY, 0, 1);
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
    const unsynced = makeDraft("unsynced", NOW + 30 * HOUR, 1, 4, true);
    const urgent = makeDraft("urgent", NOW + 20 * HOUR, 3, 4);
    const other = makeDraft("other", NOW + 40 * HOUR, 2, 4);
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
