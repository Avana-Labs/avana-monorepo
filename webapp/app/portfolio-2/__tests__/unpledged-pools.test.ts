import { describe, expect, it } from "vitest"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import type { DashboardWalletBalanceRow } from "@/app/lib/swap-system/wallet-balances"
import { pledgeBorrowUsd, unpledgedPools } from "../unpledged-pools"

const wad = (value: number) => BigInt(Math.round(value * 1e6)) * 10n ** 12n
const market = (collateralFactor: number, liquidationThreshold: number) => ({
  riskConfig: { collateralFactorWad: wad(collateralFactor), liquidationThresholdWad: wad(liquidationThreshold) },
})
const state = { accounts: {}, markets: { a: market(0.8, 0.88), b: market(0.7, 0.85) } } as unknown as BorrowSystemState
const lp = (id: string, valueUsd: number, extra: object = {}) =>
  ({ id, assetId: `${id}-lp`, isLpToken: true, valueUsd, amount: 1, sourcePositionId: id, ...extra }) as unknown as DashboardWalletBalanceRow

describe("what an unpledged LP could borrow", () => {
  it("is the borrow form's own Max: a health factor of 1.10, within the borrowing power", () => {
    // 0.88 / 1.10 = 0.8, level with the 80% collateral factor.
    expect(pledgeBorrowUsd(state, "0x1", "a", 1_000)).toBeCloseTo(800, 6)
    // The 70% collateral factor binds before 0.85 / 1.10.
    expect(pledgeBorrowUsd(state, "0x1", "b", 1_000)).toBeCloseTo(700, 6)
    expect(pledgeBorrowUsd(state, "0x1", "missing", 1_000)).toBeNull()
  })

  it("never reads above the shown Max LTV × the value", () => {
    // 0.92 / 1.10 = 83.6%, shown as 83%: 83% × $10,316.21, not 83.6%.
    const odd = { accounts: {}, markets: { c: market(0.84, 0.92) } } as unknown as BorrowSystemState
    expect(pledgeBorrowUsd(odd, "0x1", "c", 10_316.21)).toBeCloseTo(0.83 * 10_316.21, 6)
  })

  it("lists only LPs a market accepts and prices, the largest room first", () => {
    const rows = [
      lp("b", 1_000),
      lp("a", 2_000),
      lp("a", 50, { priceUnavailable: true }),
      lp("a", 60, { unsupportedLp: { venue: "x" } }),
      lp("missing", 70),
      lp("a", 80, { isLpToken: false }),
    ]
    expect(unpledgedPools(rows, state, "0x1").map((pool) => pool.marketId)).toEqual(["a", "b"])
  })
})
