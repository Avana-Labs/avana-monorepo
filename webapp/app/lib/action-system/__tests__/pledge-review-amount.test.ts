import { describe, expect, it } from "vitest"
import { mapBorrowSupplyPreviewToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"

const snapshot = (collateralUsd6: bigint) => ({
  collateralValueUsd6: collateralUsd6,
  totalBorrowedUsd6: 0n,
  availableBorrowCapacityUsd6: (collateralUsd6 * 9n) / 10n,
  healthFactorWad: null,
  currentLtvWad: 0n,
})

// AN-12 (F-059): on anvil a typed 1,000 read "Pledge 1,000 LP" while the whole $43,749.44 position was pledged.
describe("Pledge review amount", () => {
  it("shows the USD value actually pledged, under the LP pair's chip, not the typed figure as LP", () => {
    const preview = mapBorrowSupplyPreviewToActionUi(
      { intent: { id: "pledge" }, allowed: true, before: snapshot(0n), after: snapshot(43_749_440_000n), validationErrors: [], warnings: [] } as never,
      {
        symbol: "LP",
        amountUsd: 1_000,
        marketLabel: "USDC / USDT",
        poolLabel: "USDC / USDT",
        collateralSymbol: "USDC",
        borrowSymbol: "USDT",
        collateralFactorPct: 90,
        availableUsd: [0, 39_374.5],
        borrowableAssetsLabel: "GHO",
        borrowableAssetSymbols: ["GHO"],
        walletBalanceUsd: 87_061.9,
      },
    )
    expect(Number(preview.amountValue?.replace(/,/g, ""))).toBeCloseTo(43_749.44, 2)
    expect(preview.amountUnitLabel).toBeUndefined()
    expect(preview.assetLabel).toBe("USDC / USDT")
    expect(preview.amountUsd).toBeCloseTo(43_749.44, 2)
  })
})
