import { describe, expect, it } from "vitest"
import { actionErrorMessage, humanizeBlockedReason } from "@/app/lib/action-system/blocked-reason"

describe("humanizeBlockedReason", () => {
  it("scrubs an unmapped message that still leaks a wallet id or spoke", () => {
    expect(humanizeBlockedReason("Wallet wallet-1 has no debt to liquidate")).not.toMatch(/wallet-1/i)
    expect(humanizeBlockedReason("Debt position d-1 does not belong to spoke uni-v3")).not.toMatch(/spoke/i)
  })
})

// Prod 2026-09-23: a failed borrow showed "[CONVEX M(wallet/profiles:update)]
// [Request ID: 14e5d54127067663] Server Error Called by client" on the action page.
describe("actionErrorMessage", () => {
  it("never shows the raw Convex failure string", () => {
    const error = new Error(
      "[CONVEX M(wallet/profiles:update)] [Request ID: 14e5d54127067663] Server Error Called by client",
    )
    const out = actionErrorMessage(error, "Transaction was cancelled")
    expect(out).not.toMatch(/CONVEX|Request ID|Server Error/)
    expect(out).toMatch(/nothing was changed/)
  })
})
