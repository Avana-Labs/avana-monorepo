import { describe, expect, it } from "vitest"
import {
  changelogDate,
  formatChangelogDate,
  formatPlainAmount,
  isCapParameter,
  collateralRiskPctOf,
  rescaleCollateralRiskChanges,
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

// D7: Governance Activity's dates, short and on one line, in the page's language.
describe("formatChangelogDate", () => {
  const now = Date.parse("2026-12-03T12:00:00Z")
  it("drops the year in the current year and keeps it otherwise", () => {
    expect(formatChangelogDate("2026-01-04", "en", now)).toBe("Jan 4")
    expect(formatChangelogDate("2025-04-01", "en", now)).toBe("Apr 1, 2025")
  })
  it("clamps a future date to today and leaves other text alone", () => {
    expect(formatChangelogDate("2026-12-09", "en", now)).toBe("Dec 3")
    expect(formatChangelogDate("Updated", "en", now)).toBe("Updated")
  })
  it("writes the date in the page's language", () => {
    expect(formatChangelogDate("2025-04-01", "fr", now)).toBe(
      new Intl.DateTimeFormat("fr", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
        new Date("2025-04-01T00:00:00Z"),
      ),
    )
  })
})

describe("isUnlimitedCap", () => {
  it("reads Aave V4's max cap as unlimited, any other cap as a number", async () => {
    const { isUnlimitedCap } = await import("../governance-display")
    expect(isUnlimitedCap("Supply cap", "1099511627775")).toBe(true)
    expect(isUnlimitedCap("Supply cap", "1,099,511,627,775 GHO")).toBe(true)
    expect(isUnlimitedCap("Supply cap", "5000000")).toBe(false)
    expect(isUnlimitedCap("Liquidation bonus", "1099511627775")).toBe(false)
  })

  // 22 Dec QA: Governance Activity read "Collateral risk 5.00%" while the Risk Module's premium was 25%.
  it("reads Collateral risk changes on the Risk Module's premium scale, the latest ending on it", () => {
    const changes = [
      { id: "a", parameter: "Collateral risk", previous: "5.69%", current: "5.00%", date: "2026-03-09" },
      { id: "b", parameter: "Collateral factor", previous: "76.50%", current: "78.00%", date: "2026-03-27" },
      { id: "c", parameter: "Collateral risk", previous: "6.34%", current: "5.69%", date: "2025-10-18" },
    ]
    const scaled = rescaleCollateralRiskChanges(changes, 25)
    expect(scaled[0]).toMatchObject({ previous: "28.45%", current: "25.00%" })
    expect(scaled[1]).toEqual(changes[1])
    expect(scaled[2]).toMatchObject({ previous: "31.70%", current: "28.45%" })
    expect(rescaleCollateralRiskChanges(changes, 0)).toEqual(changes)
    expect(collateralRiskPctOf({ premiumBps: 2500 })).toBe(25)
    expect(collateralRiskPctOf({ premiumBps: 1000, premiumMaxBps: 5000 })).toBeNull()
  })

  // 23 Dec: two changes on 22 Dec; the date alone picked either one as the latest.
  it("takes the latest change by time when two share a date, else the list's newest-first order", () => {
    const changes = [
      { id: "old", parameter: "Collateral risk", previous: "4.00%", current: "5.00%", date: "2026-12-22", at: 1_000 },
      { id: "new", parameter: "Collateral risk", previous: "5.00%", current: "10.00%", date: "2026-12-22", at: 2_000 },
    ]
    expect(rescaleCollateralRiskChanges(changes, 25).find((c) => c.id === "new")).toMatchObject({ current: "25.00%" })
    const untimed = changes.map(({ at: _at, ...c }) => c).reverse()
    expect(rescaleCollateralRiskChanges(untimed, 25)[0]).toMatchObject({ id: "new", current: "25.00%" })
  })
})
