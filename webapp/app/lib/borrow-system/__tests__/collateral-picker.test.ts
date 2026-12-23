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

// S7-47: a Loop pool and the plain pool of its pair read as the same row twice.
describe("Pools whose hook sets the fee", () => {
  it("marks them, pledged or in the wallet, and no other row", () => {
    const state = chainBorrowState()
    const portfolio = buildPortfolioBorrowData(state, WALLET)
    const { rows } = buildCollateralPicker({
      kind: "borrow",
      supplies: portfolio.collateralPositions,
      debts: portfolio.debtPositions,
      walletLpUsd: walletLpUsdByMarket(state.accounts[WALLET]?.walletLpBalancesUsd6),
      feesUsd: {},
      catalog: selectAllAvailableCollateralPools(state, WALLET),
      dynamicFeeIds: new Set([CHAIN_MARKETS.large.slug, CHAIN_MARKETS.wallet.slug]),
    })
    expect(rows.filter((row) => row.dynamicFee).map((row) => row.pool.id)).toEqual([
      CHAIN_MARKETS.large.slug,
      CHAIN_MARKETS.wallet.slug,
    ])
  })
})

describe("C15 collateral picker, chain accounts", () => {
  const state = chainBorrowState()

  it("Borrow: pledged accounts first, largest first with value and health factor, then the LP in the wallet", () => {
    const { picker } = pickerFor(state, "borrow")
    expect(picker.rows.map((row) => [row.pool.id, row.source])).toEqual([
      [CHAIN_MARKETS.large.slug, "pledged"],
      [CHAIN_MARKETS.small.slug, "pledged"],
      [CHAIN_MARKETS.wallet.slug, "wallet"],
    ])
    const [large, small, wallet] = picker.rows
    expect(large!.valueUsd).toBeCloseTo(20_000)
    expect(large!.healthFactor).toBe(Number.POSITIVE_INFINITY)
    expect(small!.valueUsd).toBeCloseTo(5_000)
    expect(small!.healthFactor).toBeCloseTo(2)
    expect(wallet!.valueUsd).toBeCloseTo(3_000)
    // A wallet row's market holds nothing pledged: no collateral, credit or debt of its own.
    expect(wallet!.pool).toMatchObject({ collateralUsd: 0, borrowPowerUsd: 0, liquidationUsd: 0 })
  })

  it("hides the markets the wallet holds nothing in", () => {
    for (const kind of ["borrow", "remove", "claim", "repay"] as const) {
      expect(ids(pickerFor(state, kind).picker.rows)).not.toContain(CHAIN_MARKETS.empty.slug)
    }
  })

  it("defaults to the largest account the action acts on, never an empty market", () => {
    expect(pickerFor(state, "borrow").picker.defaultId).toBe(CHAIN_MARKETS.large.slug)
    expect(pickerFor(state, "remove").picker.defaultId).toBe(CHAIN_MARKETS.large.slug)
    expect(pickerFor(state, "claim").picker.defaultId).toBe(CHAIN_MARKETS.large.slug)
    expect(pickerFor(state, "repay").picker.defaultId).toBe(CHAIN_MARKETS.small.slug)
  })

  it("keeps a linked market only where the wallet holds something the action can use", () => {
    const borrow = pickerFor(state, "borrow").picker
    expect(borrow.holds(CHAIN_MARKETS.small.slug)).toBe(true)
    expect(borrow.holds(CHAIN_MARKETS.wallet.slug)).toBe(true)
    expect(borrow.holds(CHAIN_MARKETS.empty.slug)).toBe(false)
    const remove = pickerFor(state, "remove").picker
    expect(remove.holds(CHAIN_MARKETS.large.slug)).toBe(true)
    expect(remove.holds(CHAIN_MARKETS.wallet.slug)).toBe(false)
    const repay = pickerFor(state, "repay").picker
    expect(repay.holds(CHAIN_MARKETS.small.slug)).toBe(true)
    expect(repay.holds(CHAIN_MARKETS.large.slug)).toBe(false)
    // Collect fees keeps a pledged account even before it has fees; its card then says there are none yet.
    const claim = pickerFor(state, "claim").picker
    expect(claim.holds(CHAIN_MARKETS.small.slug)).toBe(true)
    expect(claim.holds(CHAIN_MARKETS.empty.slug)).toBe(false)
  })

  it("Remove lists the pledges, Collect fees every pledge (fees first), Repay the debts", () => {
    expect(ids(pickerFor(state, "remove").picker.rows)).toEqual([CHAIN_MARKETS.large.slug, CHAIN_MARKETS.small.slug])
    const claim = pickerFor(state, "claim").picker
    // Every pledged pool is listed; one without fees yet reads 0.
    expect(ids(claim.rows)).toEqual([CHAIN_MARKETS.large.slug, CHAIN_MARKETS.small.slug])
    expect(claim.rows[0]!.valueUsd).toBeCloseTo(40)
    expect(claim.rows[1]!.valueUsd).toBe(0)
    const repay = pickerFor(state, "repay").picker
    expect(ids(repay.rows)).toEqual([CHAIN_MARKETS.small.slug])
    expect(repay.rows[0]!.valueUsd).toBeCloseTo(2_000)
    expect(repay.rows[0]!.healthFactor).toBeCloseTo(2)
    expect(repay.rows.every((row) => row.source === "pledged")).toBe(true)
  })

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

  it("has nothing to list or default to for a wallet with no account and no LP", () => {
    const empty: BorrowSystemState = {
      ...state,
      accounts: {
        [WALLET]: {
          ...state.accounts[WALLET]!,
          walletLpBalancesUsd6: {},
          collateralPositions: [],
          debtPositions: [],
          rewardPositions: [],
        },
      },
    }
    for (const kind of ["borrow", "remove", "claim", "repay"] as const) {
      const { picker } = pickerFor(empty, kind)
      expect(picker.rows).toEqual([])
      expect(picker.defaultId).toBeNull()
    }
  })
})

describe("C15 collateral picker, Sandbox accounts", () => {
  const state = sandboxBorrowState()
  const account = state.accounts[WALLET]!
  const lpMarket = Object.keys(account.walletLpBalancesUsd6)[0]!
  const pledgedMarkets = new Set(account.collateralPositions.map((position) => position.marketId))
  const emptyMarkets = Object.keys(state.markets).filter((id) => !pledgedMarkets.has(id) && id !== lpMarket)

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

  it("then the LP the wallet holds unpledged, and no market it holds nothing in", () => {
    const { picker } = pickerFor(state, "borrow")
    expect(picker.rows.filter((row) => row.source === "wallet").map((row) => row.pool.id)).toEqual([lpMarket])
    expect(picker.rows.at(-1)!.pool.id).toBe(lpMarket)
    expect(emptyMarkets.length).toBeGreaterThan(0)
    for (const kind of ["borrow", "remove", "claim", "repay"] as const) {
      const listed = ids(pickerFor(state, kind).picker.rows)
      for (const id of emptyMarkets) expect(listed).not.toContain(id)
    }
  })

  it("defaults to the largest account and keeps a link only where the wallet holds something", () => {
    const { picker, portfolio } = pickerFor(state, "borrow")
    const largest = [...portfolio.collateralPositions].sort((a, b) => b.pool.collateralUsd - a.pool.collateralUsd)[0]!
    expect(picker.defaultId).toBe(largest.pool.id)
    expect(picker.holds(lpMarket)).toBe(true)
    for (const id of emptyMarkets) expect(picker.holds(id)).toBe(false)
    expect(pickerFor(state, "remove").picker.holds(lpMarket)).toBe(false)
  })

  it("Repay lists the debts largest first, defaulting to the largest", () => {
    const { picker, portfolio } = pickerFor(state, "repay")
    const owed = new Map<string, number>()
    for (const debt of portfolio.debtPositions) owed.set(debt.pool.id, (owed.get(debt.pool.id) ?? 0) + debt.borrowedUsd)
    expect(new Set(ids(picker.rows))).toEqual(new Set([...owed].filter(([, usd]) => usd > 0).map(([id]) => id)))
    expect(descending(picker.rows.map((row) => row.valueUsd))).toBe(true)
    expect(picker.defaultId).toBe(picker.rows[0]?.pool.id ?? null)
  })

  it("Collect fees lists the pledged accounts with fees, most fees first", () => {
    const { picker } = pickerFor(state, "claim")
    expect(picker.rows.length).toBeGreaterThan(0)
    expect(picker.rows.every((row) => pledgedMarkets.has(row.pool.id) && (row.valueUsd ?? 0) > 0)).toBe(true)
    expect(descending(picker.rows.map((row) => row.valueUsd))).toBe(true)
  })
})
