import { describe, expect, it } from "vitest"
import { buildRepayPreviewModel } from "@/app/lib/borrow-system/preview-builders"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import { chainBorrowState, WALLET } from "./borrow-account-fixtures"

const WAD = 10n ** 18n

/** The fixture's $2,000 GHO debt, its asset borrowing at 5% a year with no market premium. */
function state(): BorrowSystemState {
  const base = chainBorrowState()
  const debt = base.accounts[WALLET]!.debtPositions[0]!
  const market = base.markets[debt.marketId!]!
  return {
    ...base,
    markets: { ...base.markets, [debt.marketId!]: { ...market, listPremiumBps: 0 } },
    assets: {
      ...base.assets,
      [debt.assetId]: { borrowConfig: { baseBorrowAprWad: (5n * WAD) / 100n } } as BorrowSystemState["assets"][string],
    },
  }
}

// AN-6: a 500 GHO repay at 5.31% read "Interest saved (est. yearly) $0.00" on anvil.
describe("buildRepayPreviewModel interest saved", () => {
  it("is the repaid amount at the debt's APY", () => {
    expect(buildRepayPreviewModel(state(), WALLET, "debt-1", 500).yearlyInterestSavedUsd).toBeCloseTo(25.6355, 3)
  })

  it("never counts more than the outstanding debt", () => {
    expect(buildRepayPreviewModel(state(), WALLET, "debt-1", 5_000).yearlyInterestSavedUsd).toBeCloseTo(102.542, 2)
  })

  it("is zero with no amount or no debt", () => {
    expect(buildRepayPreviewModel(state(), WALLET, "debt-1", 0).yearlyInterestSavedUsd).toBe(0)
    expect(buildRepayPreviewModel(state(), WALLET, null, 500).yearlyInterestSavedUsd).toBe(0)
  })
})
