import { describe, expect, it } from "vitest"
import { deriveMultiplyCollateralBudgetUsd } from "@sandbox/app/lib/multiply-system/wallet-collateral-budget"

describe("deriveMultiplyCollateralBudgetUsd", () => {
  it("adds a parked Multiply bucket to the wallet's holding instead of replacing it (SQ3)", () => {
    const budget = deriveMultiplyCollateralBudgetUsd({
      explicitBucketsUsd: { "usdc-gho": 180.33 },
      markets: { "usdc-gho": { collateralAsset: { symbol: "USDC" } } },
      liquidHoldings: [{ symbol: "USDC", valueUsd: 15_456 }],
    })
    expect(budget["usdc-gho"]).toBeCloseTo(15_636.33, 2)
  })

  it("keeps a bucket for a market whose token the wallet does not hold", () => {
    const budget = deriveMultiplyCollateralBudgetUsd({
      explicitBucketsUsd: { "eth-usdt": 500 },
      markets: { "eth-usdt": { collateralAsset: { symbol: "ETH" } } },
      liquidHoldings: [],
    })
    expect(budget["eth-usdt"]).toBe(500)
  })
})
