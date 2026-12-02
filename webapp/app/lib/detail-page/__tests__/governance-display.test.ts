import { describe, expect, it } from "vitest"
import {
  changelogDate,
  formatPlainAmount,
  isCapParameter,
  reserveStatusKeys,
} from "@/app/lib/detail-page/governance-display"

describe("governance display", () => {
  it("reads a reserve status as words", () => {
    expect(reserveStatusKeys("borrowable")).toEqual(["Borrowable"])
    expect(reserveStatusKeys("paused, frozen")).toEqual(["Paused", "Frozen"])
    expect(reserveStatusKeys("5%")).toBeNull()
  })

  it("groups a plain cap amount and names its token", () => {
    expect(isCapParameter("Supply cap")).toBe(true)
    expect(isCapParameter("Reserve factor")).toBe(false)
    expect(formatPlainAmount("5000000", "DAI")).toBe("5,000,000 DAI")
    expect(formatPlainAmount("1000000")).toBe("1,000,000")
    expect(formatPlainAmount("85%")).toBe("85%")
    expect(formatPlainAmount("$25.0M")).toBe("$25.0M")
  })

  it("never shows a date after today", () => {
    const now = Date.UTC(2026, 11, 1, 12)
    expect(changelogDate("2026-12-06", now)).toBe("2026-12-01")
    expect(changelogDate("2026-05-10", now)).toBe("2026-05-10")
    expect(changelogDate("Updated", now)).toBe("Updated")
  })
})
