import { describe, expect, it } from "vitest"
import { claimSelectItemsForWallet } from "@/app/lib/action-system/resolve-borrow-context"
import { buildCollateralPicker, walletLpUsdByMarket, type CollateralPickerKind } from "@/app/lib/borrow-system/collateral-picker"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import { selectAllAvailableCollateralPools } from "@/app/lib/borrow-system/selectors"
import { CHAIN_MARKETS, WALLET, chainBorrowState, sandboxBorrowState } from "./borrow-account-fixtures"

/** The picker exactly as the Borrow actions build it: from the accounts Portfolio reads (`buildPortfolioBorrowData`). */
function pickerFor(state: BorrowSystemState, kind: CollateralPickerKind, marketIds?: readonly string[]) {
  const portfolio = buildPortfolioBorrowData(state, WALLET)
  const feesUsd: Record<string, number> = {}
  for (const item of claimSelectItemsForWallet({ state } as never, WALLET)) {
    feesUsd[item.marketId] = (feesUsd[item.marketId] ?? 0) + item.claimableUsd
  }
  return {
    portfolio,
    picker: buildCollateralPicker({
      kind,
      supplies: portfolio.collateralPositions,
      debts: portfolio.debtPositions,
      walletLpUsd: walletLpUsdByMarket(state.accounts[WALLET]?.walletLpBalancesUsd6),
      feesUsd,
      catalog: selectAllAvailableCollateralPools(state, WALLET),
      marketIds,
    }),
  }
}

const ids = (rows: readonly { pool: { id: string } }[]) => rows.map((row) => row.pool.id)
const descending = (values: readonly (number | null)[]) =>
  values.every((value, index) => index === 0 || (values[index - 1] ?? -1) >= (value ?? -1))

describe("collateral picker, chain accounts", () => {
  const state = chainBorrowState()

  it("on an asset page, lists only the markets that lend its asset", () => {
    const { picker } = pickerFor(state, "borrow", [CHAIN_MARKETS.small.slug, CHAIN_MARKETS.empty.slug])
    expect(ids(picker.rows)).toEqual([CHAIN_MARKETS.small.slug])
    expect(picker.defaultId).toBe(CHAIN_MARKETS.small.slug)
    expect(picker.holds(CHAIN_MARKETS.large.slug)).toBe(false)
  })

  it("keeps an account whose price is unavailable, its figures unknown", () => {
    const unread: BorrowSystemState = {
      ...state,
      accounts: {
        [WALLET]: { ...state.accounts[WALLET]!, unavailableMarketIds: [CHAIN_MARKETS.empty.slug] },
      },
    }
    const { picker } = pickerFor(unread, "borrow")
    const row = picker.rows.find((entry) => entry.pool.id === CHAIN_MARKETS.empty.slug)
    expect(row).toMatchObject({ source: "pledged", valueUsd: null, healthFactor: null })
    // Unknown last among the pledges, and never the default.
    expect(ids(picker.rows).indexOf(CHAIN_MARKETS.empty.slug)).toBe(2)
    expect(picker.defaultId).toBe(CHAIN_MARKETS.large.slug)
  })
})

describe("collateral picker, Sandbox accounts", () => {
  const state = sandboxBorrowState()

  it("lists the accounts Portfolio shows, with its values and health factors, largest first", () => {
    const { picker, portfolio } = pickerFor(state, "borrow")
    const pledged = picker.rows.filter((row) => row.source === "pledged")
    const shown = portfolio.collateralPositions.filter((supply) => supply.pool.collateralUsd > 0)
    expect(pledged.length).toBe(shown.length)
    expect(pledged.length).toBeGreaterThan(1)
    expect(new Set(ids(pledged))).toEqual(new Set(shown.map((supply) => supply.pool.id)))
    for (const row of pledged) {
      const supply = shown.find((entry) => entry.pool.id === row.pool.id)!
      expect(row.valueUsd).toBe(supply.pool.collateralUsd)
      expect(row.healthFactor).toBe(supply.healthFactor)
    }
    const total = pledged.reduce((sum, row) => sum + (row.valueUsd ?? 0), 0)
    expect(total).toBeCloseTo(shown.reduce((sum, supply) => sum + supply.pool.collateralUsd, 0))
    expect(descending(pledged.map((row) => row.valueUsd))).toBe(true)
  })
})
