import { describe, expect, it } from "vitest"
import { chainBorrowPositions, type AccountViewLike } from "@/app/lib/borrow-system/chain-positions"
import { borrowMarketFromSnapshot, emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import { selectBorrowSnapshot, selectPortfolioDebtRows } from "@/app/lib/borrow-system/dashboard-selectors"
import { currentCollateralValueUsd6, currentDebtValueUsd6 } from "@/app/lib/borrow-system/model"

const SPOKE = "0x00000000000000000000000000000000000000aa"
const PROXY = "0x00000000000000000000000000000000000000bb"
const USD = 10n ** 26n
const RAY = 10n ** 27n

const pool = borrowMarketFromSnapshot(
  {
    slug: "weth-usdc-30",
    scope: "pool",
    spokeId: SPOKE,
    lpPriceUsd: 2.5,
    suppliedUsd: 0,
    borrowedUsd: 0,
    availableUsd: 0,
    utilizationPct: 0,
    supplyApyPct: 0,
    borrowAprPct: 0,
    tvlUsd: 0,
    volumeUsd: 0,
    feesUsd: 0,
  },
  [],
)
const markets = { [pool.id]: pool }
const accounts = [{ chainId: 31337, marketId: "7", spoke: SPOKE, proxy: PROXY, poolSlug: pool.id }]
const reserves = [
  { chainId: 31337, spoke: SPOKE, reserveId: "1", asset: "0xusdc", assetSlug: "usdc-a", decimals: 6, priceUsd8: "100000000" },
  { chainId: 31337, spoke: SPOKE, reserveId: "2", asset: "0xusdt", assetSlug: "usdt-a", decimals: 6, priceUsd8: "99000000" },
]

function view(over: Partial<AccountViewLike>): AccountViewLike {
  return {
    marketId: 7n,
    spoke: SPOKE,
    proxy: PROXY,
    deployed: true,
    totalCollateralValue: 43_750n * USD,
    totalDebtValueRay: 0n,
    debts: [],
    markets: [{ collateralEnabled: true, suppliedAssets: 1n }],
    ...over,
  }
}

describe("chainBorrowPositions", () => {
  it("values the collateral at the account's chain value", () => {
    const { collateralPositions, debtPositions } = chainBorrowPositions([{ chainId: 31337, view: view({}) }], accounts, reserves, markets)
    expect(collateralPositions).toHaveLength(1)
    expect(collateralPositions[0]!.marketId).toBe(pool.id)
    expect(currentCollateralValueUsd6(collateralPositions[0]!, pool)).toBe(43_750_000_000n)
    expect(debtPositions).toEqual([])
  })

  it("takes a lone debt at the account's debt value", () => {
    const { debtPositions } = chainBorrowPositions(
      [
        {
          chainId: 31337,
          view: view({
            totalDebtValueRay: 1_200n * USD * RAY,
            debts: [
              { reserveId: 1n, asset: "0xusdc", total: 1_200_000_000n },
              { reserveId: 2n, asset: "0xusdt", total: 0n },
            ],
          }),
        },
      ],
      accounts,
      reserves,
      markets,
    )
    expect(debtPositions).toHaveLength(1)
    expect(debtPositions[0]).toMatchObject({ assetId: "usdc-a", marketId: pool.id, spokeId: SPOKE })
    expect(currentDebtValueUsd6(debtPositions[0]!)).toBe(1_200_000_000n)
  })

  it("values several debts at their Hub prices", () => {
    const { debtPositions } = chainBorrowPositions(
      [
        {
          chainId: 31337,
          view: view({
            totalDebtValueRay: 1_992n * USD * RAY,
            debts: [
              { reserveId: 1n, asset: "0xusdc", total: 1_200_000_000n },
              { reserveId: 2n, asset: "0xusdt", total: 800_000_000n },
            ],
          }),
        },
      ],
      accounts,
      reserves,
      markets,
    )
    expect(debtPositions.map((d) => currentDebtValueUsd6(d))).toEqual([1_200_000_000n, 792_000_000n])
  })

  it("shows the weakest isolated account on a shared Spoke", () => {
    const wallet = "wallet"
    const second = { ...pool, id: "second-market" }
    const otherProxy = "0x00000000000000000000000000000000000000cc"
    const allMarkets = { ...markets, [second.id]: second }
    const debt = { reserveId: 1n, asset: "0xusdc", total: 1_200_000_000n }
    const { collateralPositions, debtPositions } = chainBorrowPositions([
      { chainId: 31337, view: view({ healthFactor: 4n * 10n ** 18n, totalDebtValueRay: 1_200n * USD * RAY, debts: [debt] }) },
      { chainId: 31337, view: view({ marketId: 8n, proxy: otherProxy, healthFactor: 9n * 10n ** 17n, totalDebtValueRay: 1_200n * USD * RAY, debts: [debt] }) },
    ], [...accounts, { ...accounts[0]!, marketId: "8", proxy: otherProxy, poolSlug: second.id }], reserves, allMarkets)
    const empty = emptyBorrowSystemState(wallet)
    const state = {
      ...empty, markets: allMarkets,
      accounts: { [wallet]: { ...empty.accounts[wallet]!, collateralPositions, debtPositions } },
    }
    expect(selectPortfolioDebtRows(state, wallet).map((row) => row.healthFactor)).toEqual([4, 0.9])
    expect(selectBorrowSnapshot(state, wallet).averageHealthFactor).toBe(0.9)
  })

  it("reports interest only when indexed principal matches the live debt shares", () => {
    const debt = { reserveId: 1n, asset: "0xusdc", total: 1_200_000_000n, drawnShares: 100n }
    const data = [{ chainId: 31337, view: view({ totalDebtValueRay: 1_200n * USD * RAY, debts: [debt] }) }]
    const basis = { key: `31337:${SPOKE}:${PROXY}:1`, principal: "1100000000", openedAt: 1_000, shares: "100" }
    const read = (shares: string) => chainBorrowPositions(data, accounts, reserves, markets, [{ ...basis, shares }]).debtPositions[0]
    expect(read("100")).toMatchObject({ outstandingInterestUsd6: 100_000_000n, openedAt: 1_000 })
    expect(read("99")).toMatchObject({ outstandingInterestUsd6: null })
  })

  it("leaves out accounts of markets the Borrow list does not show", () => {
    const out = chainBorrowPositions([{ chainId: 31337, view: view({ marketId: 8n }) }], accounts, reserves, markets)
    expect(out).toEqual({ collateralPositions: [], debtPositions: [] })
  })

  it("keeps same-numbered markets and position keys separate across integrations", () => {
    const secondProxy = "0x00000000000000000000000000000000000000cc"
    const secondPool = { ...pool, id: "second-pool" }
    const positionKey = `0x${"0".repeat(63)}1` as const
    const debt = [{ reserveId: 1n, asset: "0xusdc", total: 1_000_000n }]
    const out = chainBorrowPositions([
      {
        chainId: 31337,
        view: view({
          totalDebtValueRay: USD * RAY, debts: debt,
          positions: [{ key: positionKey, record: { account: PROXY, marketId: 7n, liquidity: 1n, credit: 1n } }],
        }),
      },
      {
        chainId: 31337,
        view: view({
          proxy: secondProxy, totalDebtValueRay: USD * RAY, debts: debt,
          positions: [{ key: positionKey, record: { account: secondProxy, marketId: 7n, liquidity: 1n, credit: 1n } }],
        }),
      },
    ], [
      { ...accounts[0]!, integrationId: 1 },
      { ...accounts[0]!, integrationId: 2, proxy: secondProxy, poolSlug: secondPool.id },
    ], reserves, { ...markets, [secondPool.id]: secondPool })
    expect(out.collateralPositions.map((p) => p.id)).toEqual([
      `collateral:31337:1:7:${positionKey}`, `collateral:31337:2:7:${positionKey}`,
    ])
    expect(out.debtPositions.map((p) => p.id)).toEqual(["debt:31337:1:7:1", "debt:31337:2:7:1"])
  })
})
