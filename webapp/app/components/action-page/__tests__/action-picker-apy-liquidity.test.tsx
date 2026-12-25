import { cleanup } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { lendDepositSelectItems } from "@/app/lib/action-system/resolve-lend-context"
import { borrowSelectItemsForMarket } from "@/app/lib/action-system/resolve-borrow-context"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(cleanup)

const WALLET = "0x00000000000000000000000000000000000000aa"

/** Two Earn markets the wallet holds, one with a risk premium on top of its base APY. */
const lendSession = {
  state: {
    markets: {
      gho: {
        marketId: "gho",
        asset: { name: "Gho Token", symbol: "GHO" },
        supplyApy: 0.0345,
        riskPremiumApy: 0.012,
        availableLiquidityUsd: 12_340_000,
        availableLiquidity: 12_340_000,
        assetPriceUsd: 1,
      },
      usdc: {
        marketId: "usdc",
        asset: { name: "USD Coin", symbol: "USDC" },
        supplyApy: 0.021,
        riskPremiumApy: null,
        availableLiquidityUsd: 870_000,
        availableLiquidity: 870_000,
        assetPriceUsd: 1,
      },
    },
    walletBalances: { [WALLET]: { gho: 250, usdc: 10 } },
    positions: {},
  },
} as unknown as Parameters<typeof lendDepositSelectItems>[0]

/** A Spoke's borrowable GHO with a collateral risk premium: the premium belongs to the review, not the picker. */
const borrowAsset = { id: "core:gho", name: "Gho Token", symbol: "GHO", borrowApr: 4.8, riskPremiumAprPct: 1.4 }
const borrowSession = {
  state: {
    assets: { "core:gho": { spokeId: "core", contextLabel: "", snapshot: { availableLiquidityUsd6: 45_800_000_000_000n } } },
    markets: {},
    accounts: {},
  },
  borrowableAssets: [borrowAsset],
  getBorrowableAssetsForMarket: () => [borrowAsset],
  marketSummaries: [],
  collateralPools: [],
} as unknown as Parameters<typeof borrowSelectItemsForMarket>[0]

const APY = /^\d+(?:\.\d+)?% APY$/

// Deposit lists what the wallet holds (its amount over its value, the largest first), as pro.aave.com
// does; Borrow, where nothing is held yet, keeps the APY over "$X liquidity", with no green premium beside it.
describe("action pickers: what you hold, or the APY over the liquidity", () => {
  it("Deposit lists only what the wallet holds, its amount over its value, the largest first", () => {
    const items = lendDepositSelectItems(lendSession, WALLET)
    expect(items.map((item) => [item.symbol, item.trailingLabel, item.trailingSublabel])).toEqual([
      ["GHO", "250.00 GHO", "$250.00"],
      ["USDC", "10.00 USDC", "$10.00"],
    ])
    const state = { ...lendSession.state, walletBalances: { [WALLET]: { gho: 0, usdc: 10 } } }
    const empty = { ...lendSession, state } as unknown as typeof lendSession
    expect(lendDepositSelectItems(empty, WALLET).map((item) => item.symbol)).toEqual(["USDC"])
  })

  it("Borrow lists the asset's base APY over its own liquidity, the premium left to the review", () => {
    const items = borrowSelectItemsForMarket(borrowSession, "pool-1", WALLET)
    expect(items).toHaveLength(1)
    const [item] = items
    expect(item!.trailingLabel).toMatch(APY)
    expect(item!.trailingSublabel).toBe("$45.80M liquidity")
    // No green "+X%" beside the rate, and never "available" (the position's room) in the liquidity's place.
    expect(item).not.toHaveProperty("trailingAccent")
    expect(JSON.stringify(item)).not.toMatch(/\+\d/)
  })
})
