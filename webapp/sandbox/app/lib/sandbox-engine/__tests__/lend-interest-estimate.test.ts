import { describe, expect, it } from "vitest"
import { reestimateLendInterest } from "@sandbox/app/lib/lend-system/use-lend-session"

const YEAR_MS = 365 * 24 * 60 * 60 * 1000

/** A deposit opened a year ago whose interest was estimated at 4%, on a market now read at `supplyApy`. */
const stateAt = (supplyApy: number, status = "active") =>
  ({
    positions: { a: { marketId: "usdc", status, currentSuppliedAmount: 1_000, principalAmount: 960, interestEarned: 40, openedAt: Date.now() - YEAR_MS } },
    markets: { usdc: { supplyApy } },
  }) as unknown as Parameters<typeof reestimateLendInterest>[0]

describe("a deposit's estimated interest", () => {
  it("follows the rates once they load, the balance unchanged", () => {
    const next = reestimateLendInterest(stateAt(0.05), new Set(["a"])).positions.a!
    expect(next.interestEarned).toBeCloseTo(50, 3)
    expect(next.principalAmount).toBeCloseTo(950, 3)
    expect(next.currentSuppliedAmount).toBe(1_000)
  })

  it("leaves interest the ledger states, and closed deposits, alone", () => {
    const stated = stateAt(0.05)
    expect(reestimateLendInterest(stated, new Set())).toBe(stated)
    const closed = stateAt(0.05, "closed")
    expect(reestimateLendInterest(closed, new Set(["a"]))).toBe(closed)
  })
})
