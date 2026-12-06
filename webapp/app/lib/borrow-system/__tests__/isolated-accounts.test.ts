import { describe, expect, it } from "vitest"
import { chainBorrowPositions, type AccountViewLike } from "@/app/lib/borrow-system/chain-positions"
import { borrowMarketFromSnapshot, emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import {
  accountSummaryTotals,
  selectBorrowSnapshot,
  selectPortfolioDebtRows,
  selectPortfolioSupplyRows,
  weakestAccountHealthFactor,
} from "@/app/lib/borrow-system/dashboard-selectors"
import { selectAllAvailableCollateralPools, selectBorrowCollateralPools } from "@/app/lib/borrow-system/selectors"
import { selectHomeDebtMap } from "@/app/lib/borrow-system/home-runtime"
import { computeHealthFactor } from "@/app/components/home/shared"

// anvil-qa F-051 (2 Dec 2026): two markets of one pool on the same Spoke, each with its own account (proxy). Account
// 1:1 holds $87,499.91 and owes $2,000 (HF 39.37); account 1:2 holds $9,950.61 and owes $5,000 (HF 1.79, 56% of its
// own $8,955.55 limit). The UI added the two together: "HF 17.54", "6% used · Liq. $87,705.47".
const SPOKE = "0x00000000000000000000000000000000000000aa"
const FULL_PROXY = "0x00000000000000000000000000000000000000b1"
const CUSTOM_PROXY = "0x00000000000000000000000000000000000000b2"
const USD = 10n ** 26n
const RAY = 10n ** 27n
const WALLET = "wallet"

function market(slug: string) {
  return borrowMarketFromSnapshot(
    {
      slug,
      scope: "pool",
      spokeId: SPOKE,
      lpPriceUsd: 1,
      suppliedUsd: 0,
      borrowedUsd: 0,
      availableUsd: 0,
      utilizationPct: 0,
      supplyApyPct: 0,
      borrowAprPct: 0,
      tvlUsd: 0,
      volumeUsd: 0,
      feesUsd: 0,
      // Aave V4: one collateral factor sizes both the limit and the liquidation.
      maxLtvPct: 90,
      liquidationThresholdPct: 90,
    },
    [],
  )
}

const full = market("v3-usdc-usdt-full")
const custom = market("v3-usdc-usdt-custom")
const markets = { [full.id]: full, [custom.id]: custom }
const refs = [
  { chainId: 31337, marketId: "1", spoke: SPOKE, proxy: FULL_PROXY, poolSlug: full.id },
  { chainId: 31337, marketId: "2", spoke: SPOKE, proxy: CUSTOM_PROXY, poolSlug: custom.id },
]
const reserves = [
  {
    chainId: 31337,
    spoke: SPOKE,
    reserveId: "1",
    asset: "0xusdc",
    assetSlug: "usdc-a",
    decimals: 6,
    priceUsd8: "100000000",
  },
  {
    chainId: 31337,
    spoke: SPOKE,
    reserveId: "2",
    asset: "0xgho",
    assetSlug: "gho-a",
    decimals: 6,
    priceUsd8: "100000000",
  },
]

function view(over: Partial<AccountViewLike>): AccountViewLike {
  return {
    marketId: 1n,
    spoke: SPOKE,
    proxy: FULL_PROXY,
    deployed: true,
    totalCollateralValue: 0n,
    totalDebtValueRay: 0n,
    debts: [],
    markets: [{ collateralEnabled: true, suppliedAssets: 1n }],
    ...over,
  }
}

function walletState() {
  const { collateralPositions, debtPositions } = chainBorrowPositions(
    [
      {
        chainId: 31337,
        view: view({
          healthFactor: 3937n * 10n ** 16n,
          totalCollateralValue: (8_749_991n * USD) / 100n,
          totalDebtValueRay: 2_000n * USD * RAY,
          debts: [{ reserveId: 1n, asset: "0xusdc", total: 2_000_000_000n }],
        }),
      },
      {
        chainId: 31337,
        view: view({
          marketId: 2n,
          proxy: CUSTOM_PROXY,
          healthFactor: 17_911n * 10n ** 14n,
          totalCollateralValue: (995_061n * USD) / 100n,
          totalDebtValueRay: 5_000n * USD * RAY,
          debts: [
            { reserveId: 1n, asset: "0xusdc", total: 2_000_000_000n },
            { reserveId: 2n, asset: "0xgho", total: 3_000_000_000n },
          ],
        }),
      },
    ],
    refs,
    reserves,
    markets,
  )
  const empty = emptyBorrowSystemState(WALLET)
  return {
    ...empty,
    markets,
    accounts: { [WALLET]: { ...empty.accounts[WALLET]!, collateralPositions, debtPositions } },
  }
}

describe("separate accounts on one Spoke (F-051)", () => {
  it("gives each account its own Portfolio row, limit, use and health factor", () => {
    const rows = selectPortfolioSupplyRows(walletState(), WALLET)
    const byId = Object.fromEntries(rows.map((row) => [row.pool.id, row]))
    expect(rows).toHaveLength(2)

    expect(byId[custom.id]!.borrowedUsd).toBeCloseTo(5_000, 2)
    expect(byId[custom.id]!.liquidationThresholdUsd).toBeCloseTo(8_955.55, 1)
    expect(byId[custom.id]!.borrowedUsd / byId[custom.id]!.liquidationThresholdUsd).toBeCloseTo(0.558, 3)
    expect(byId[custom.id]!.healthFactor).toBeCloseTo(1.7911, 4)
    // "Available to borrow" is the borrow form's safe maximum (a health factor of 1.10): 8,955.55 / 1.10 − 5,000.
    expect(byId[custom.id]!.remainingBorrowPowerUsd).toBeCloseTo(8_955.55 / 1.1 - 5_000, 1)

    expect(byId[full.id]!.borrowedUsd).toBeCloseTo(2_000, 2)
    expect(byId[full.id]!.liquidationThresholdUsd).toBeCloseTo(78_749.92, 1)
    expect(byId[full.id]!.healthFactor).toBeCloseTo(39.37, 2)
  })

  it("shows each account's own debt and health factor in the Borrow picker", () => {
    const state = walletState()
    const debts = selectHomeDebtMap(state, WALLET)
    expect(debts[full.id]).toBeCloseTo(2_000, 2)
    expect(debts[custom.id]).toBeCloseTo(5_000, 2)

    const pools = Object.fromEntries(selectAllAvailableCollateralPools(state, WALLET).map((pool) => [pool.id, pool]))
    expect(pools[full.id]!.collateralUsd).toBeCloseTo(87_499.91, 2)
    expect(pools[custom.id]!.collateralUsd).toBeCloseTo(9_950.61, 2)
    expect(computeHealthFactor(pools[full.id]!, debts[full.id]!)).toBeCloseTo(39.37, 2)
    expect(computeHealthFactor(pools[custom.id]!, debts[custom.id]!)).toBeCloseTo(1.791, 3)
  })

  it("keeps each debt row on its own account's limit and health factor", () => {
    const rows = selectPortfolioDebtRows(walletState(), WALLET)
    expect(rows).toHaveLength(3)
    for (const row of rows.filter((entry) => entry.pool.id === custom.id)) {
      expect(row.liquidationThresholdUsd).toBeCloseTo(8_955.55, 1)
      expect(row.healthFactor).toBeCloseTo(1.7911, 4)
    }
  })

  it("makes one row per account when an account holds several NFTs", () => {
    const state = walletState()
    const account = state.accounts[WALLET]!
    const nft = account.collateralPositions.find((position) => position.marketId === full.id)!
    const twoNfts = {
      ...state,
      accounts: {
        [WALLET]: { ...account, collateralPositions: [...account.collateralPositions, { ...nft, id: `${nft.id}:2` }] },
      },
    }
    const pools = selectBorrowCollateralPools(twoNfts, WALLET)
    expect(pools.map((pool) => pool.id).sort()).toEqual([custom.id, full.id].sort())
    expect(pools.find((pool) => pool.id === full.id)!.collateralUsd).toBeCloseTo(2 * 87_499.91, 1)
  })

  it("summarizes the accounts by the weakest one, and counts each account's limit once", () => {
    const state = walletState()
    expect(selectBorrowSnapshot(state, WALLET).averageHealthFactor).toBeCloseTo(1.7911, 4)

    const debtRows = selectPortfolioDebtRows(state, WALLET)
    expect(weakestAccountHealthFactor(debtRows)).toBeCloseTo(1.7911, 4)
    expect(weakestAccountHealthFactor(selectPortfolioSupplyRows(state, WALLET))).toBeCloseTo(1.7911, 4)
    // Two debts on account 1:2: its collateral and liquidation value count once.
    const totals = accountSummaryTotals(debtRows)
    expect(totals.collateralUsd).toBeCloseTo(87_499.91 + 9_950.61, 1)
    expect(totals.liquidationValueUsd).toBeCloseTo(78_749.92 + 8_955.55, 1)
    expect(weakestAccountHealthFactor([])).toBeNull()
  })
})
