import { describe, expect, it } from "vitest"
import { calculateCreditMetrics, formatFixed } from "@sandbox/app/lib/credit-engine"
import { accrueBorrowSystemState } from "@sandbox/app/lib/credit-engine/accrue"
import { makeExampleBorrowSystemState } from "./fixtures"

describe("borrow state accrual", () => {

  it("increases accrued interest earned and owed over time", () => {
    const start = makeExampleBorrowSystemState()
    const before = calculateCreditMetrics(start, "wallet-1")
    const accrued = accrueBorrowSystemState(start, start.now + 30 * 24 * 60 * 60 * 1000)
    const after = calculateCreditMetrics(accrued, "wallet-1")

    expect(after.interestEarnedUsd6).toBeGreaterThan(before.interestEarnedUsd6)
    expect(after.interestOwedUsd6).toBeGreaterThan(before.interestOwedUsd6)
    expect(formatFixed(after.interestOwedUsd6, 6)).toBe("26.49863")
  })
})
