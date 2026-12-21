import { describe, expect, it } from "vitest"
import { estimateLendPreview } from "@/app/lib/action-system/lend-estimate"

const input = { amount: 500, supplied: 1_000, principal: 900, priceUsd: 2, apy: 0.04, availableLiquidity: 1_200 }

// S7-10: a typed amount read "$0.00" with no rows for about two seconds, until the chain preview landed.
describe("estimateLendPreview", () => {
  it("adds a deposit to the supply at once", () => {
    const { before, after } = estimateLendPreview({} as never, { ...input, kind: "deposit" })
    expect([before.suppliedValueUsd, after.suppliedValueUsd]).toEqual([2_000, 3_000])
    expect(after.principalAmount).toBe(1_400)
  })

  it("takes a withdrawal from the supply and its principal alike, never below zero", () => {
    const { after } = estimateLendPreview({} as never, { ...input, kind: "withdraw" })
    expect([after.suppliedAmount, after.principalAmount]).toEqual([500, 450])
    const all = estimateLendPreview({} as never, { ...input, amount: 5_000, kind: "withdraw" })
    expect(all.after.suppliedAmount).toBe(0)
  })
})
