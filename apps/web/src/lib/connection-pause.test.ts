import { describe, expect, it } from "vitest"
import { connectionPause } from "./connection-pause"

describe("connectionPause", () => {
  it("uses delay-seconds and the base delay", () => {
    expect(connectionPause("2", 1000, 0, 10_000)).toBe(2000)
    expect(connectionPause(" 0 ", 1500, 0, 10_000)).toBe(1500)
    expect(connectionPause(null, 1500, 0, 10_000)).toBe(1500)
  })
  it("returns null for overflow, invalid arguments and tight deadlines", () => {
    expect(connectionPause("9".repeat(30), 1, 0, 1000)).toBeNull()
    expect(connectionPause("1", 500, 0, 1000)).toBeNull()
    expect(connectionPause("1", 100, 100, 100)).toBeNull()
    expect(connectionPause("1", 0, 0, 100)).toBeNull()
    expect(connectionPause("1", Number.NaN, 0, 100)).toBeNull()
  })
  it("ignores malformed values and parses exact RFC1123 GMT dates", () => {
    const at = "Sun, 06 Nov 1994 08:49:37 GMT"
    expect(connectionPause("abc", 100, 0, 1000)).toBe(100)
    expect(connectionPause("Sun, 06 Nov 1994 08:49:37", 1000, 0, 10_000)).toBe(1000)
    expect(connectionPause(at, 1000, Date.parse(at) - 3000, Date.parse(at) + 1000)).toBe(3000)
    expect(connectionPause(at, 4000, Date.parse(at) - 3000, Date.parse(at) + 1000)).toBeNull()
  })
})
