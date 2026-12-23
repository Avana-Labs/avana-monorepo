import { describe, expect, it } from "vitest"
import { accruedLpFeesUsd } from "@sandbox/app/lib/borrow-system/use-borrow-session"

const DAY = 24 * 60 * 60 * 1000

describe("accruedLpFeesUsd", () => {
  it("accrues value × fee APY over the time held", () => {
    // $57,000 at 25% for 3 days
    expect(accruedLpFeesUsd(57_000, 0.25, 0, 3 * DAY)).toBeCloseTo(117.12, 2)
  })

  it("is zero with no value, no APY or no time", () => {
    expect(accruedLpFeesUsd(0, 0.25, 0, DAY)).toBe(0)
    expect(accruedLpFeesUsd(1_000, 0, 0, DAY)).toBe(0)
    expect(accruedLpFeesUsd(1_000, 0.25, DAY, DAY)).toBe(0)
  })
})
