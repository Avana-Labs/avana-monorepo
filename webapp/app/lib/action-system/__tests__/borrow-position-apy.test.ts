import { describe, expect, it } from "vitest"
import {
  mapBorrowRepayPreviewToActionUi,
  mapBorrowSupplyPreviewToActionUi,
  mapBorrowTransactionPreviewToActionUi,
} from "@/app/lib/action-system/adapters/borrow-preview-mapper"

const usd6 = (usd: number) => BigInt(Math.round(usd * 1e6))
const snapshot = (collateralUsd: number, debtUsd: number) => ({
  collateralValueUsd6: usd6(collateralUsd),
  borrowCapacityUsd6: usd6(collateralUsd * 0.7),
  availableBorrowCapacityUsd6: usd6(collateralUsd * 0.7 - debtUsd),
  totalBorrowedUsd6: usd6(debtUsd),
  healthFactorWad: debtUsd > 0 ? BigInt(Math.round(((collateralUsd * 0.8) / debtUsd) * 1e6)) * 10n ** 12n : null,
  currentLtvWad: 0n,
})
const preview = (before: ReturnType<typeof snapshot>, after: ReturnType<typeof snapshot>) =>
  ({ intent: { id: "x" }, allowed: true, before, after, validationErrors: [], warnings: [] }) as never

// $1,000 of collateral earning 15%, $300 of debt at 6%: $132 a year on $700 of equity, 18.86%.
const position = { earnsUsd: 150, costsUsd: 18, collateralApy: 0.15, debtRate: 0.06 }
const apy = (ui: { metrics: ReadonlyArray<{ id: string; before?: string; after?: string }> }) =>
  ui.metrics.find((row) => row.id === "position-apy")

describe("Position APY on borrow reviews", () => {
  it("falls after a borrow: the new debt's interest is a cost on the same capital", () => {
    const ui = mapBorrowTransactionPreviewToActionUi(preview(snapshot(1000, 300), snapshot(1000, 400)), {
      position,
      symbol: "GHO",
      amountUsd: 100,
      priceUsd: 1,
      marketLabel: "GHO / USDC",
      ratePct: 6,
      balanceLabel: "Available to borrow",
      balanceUsd: 10_000,
    })
    expect(apy(ui)?.before).toBe("18.86%")
    // $126 on the same $700.
    expect(apy(ui)?.after).toBe("18.00%")
  })

  it("rises after a repay", () => {
    const ui = mapBorrowRepayPreviewToActionUi(preview(snapshot(1000, 300), snapshot(1000, 200)), {
      position,
      symbol: "GHO",
      amountUsd: 100,
      priceUsd: 1,
      marketLabel: "GHO / USDC",
      selectedDebtUsd: 300,
      yearlyInterestSavedUsd: 6,
    })
    expect(apy(ui)?.after).toBe("19.71%")
  })

  it("counts pledged collateral as new capital", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(preview(snapshot(0, 0), snapshot(500, 0)), {
      position: { earnsUsd: 0, costsUsd: 0, collateralApy: 0.15, debtRate: 0 },
      symbol: "LP",
      amountUsd: 500,
      marketLabel: "GHO / USDC",
      poolLabel: "GHO / USDC",
      collateralSymbol: "GHO",
      borrowSymbol: "USDC",
      collateralFactorPct: 70,
      availableUsd: [0, 350],
      borrowableAssetsLabel: "GHO",
      borrowableAssetSymbols: ["GHO"],
    })
    expect(apy(ui)?.after).toBe("15.00%")
  })

  it("has no annual projected earnings row", () => {
    const ui = mapBorrowSupplyPreviewToActionUi(preview(snapshot(0, 0), snapshot(500, 0)), {
      position,
      symbol: "LP",
      amountUsd: 500,
      marketLabel: "GHO / USDC",
      poolLabel: "GHO / USDC",
      collateralSymbol: "GHO",
      borrowSymbol: "USDC",
      collateralFactorPct: 70,
      availableUsd: [0, 350],
      borrowableAssetsLabel: "GHO",
      borrowableAssetSymbols: ["GHO"],
    })
    expect(ui.metrics.some((row) => row.id === "annual-earnings")).toBe(false)
  })
})
