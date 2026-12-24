import { describe, expect, it } from "vitest"
import { positionYield } from "@/app/lib/borrow-system/dashboard-selectors"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import { chainBorrowState, WALLET } from "./borrow-account-fixtures"

const WAD = 10n ** 18n

/** The fixture's account: its pool earning 10% a year in fees, its GHO debt at 5%. */
function fixture() {
  const base = chainBorrowState()
  const debt = base.accounts[WALLET]!.debtPositions[0]!
  const marketId = debt.marketId!
  const market = base.markets[marketId]!
  const state = {
    ...base,
    markets: {
      ...base.markets,
      [marketId]: { ...market, listPremiumBps: 0, snapshot: { ...market.snapshot, feeApyWad: WAD / 10n } },
    },
    assets: {
      ...base.assets,
      [debt.assetId]: { borrowConfig: { baseBorrowAprWad: (5n * WAD) / 100n } } as BorrowSystemState["assets"][string],
    },
  } as BorrowSystemState
  return { state, marketId, assetId: debt.assetId }
}

describe("positionYield", () => {
  it("counts the account's own collateral at the pool's fees and its own debt at its rate", () => {
    const { state, marketId, assetId } = fixture()
    const result = positionYield(state, WALLET, marketId, assetId)
    expect(result.collateralApy).toBeCloseTo(0.1)
    expect(result.debtRate).toBeGreaterThan(0.049)
    // $2,000 of GHO owed.
    expect(result.costsUsd).toBeCloseTo(2_000 * result.debtRate, 2)
    expect(result.earnsUsd).toBeGreaterThan(0)
  })

  it("is all zero for a wallet with nothing there, and never counts another account", () => {
    const { state, marketId } = fixture()
    expect(positionYield(state, "0xnobody", marketId)).toMatchObject({ earnsUsd: 0, costsUsd: 0, debtRate: 0 })
  })
})
