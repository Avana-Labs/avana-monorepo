import { describe, expect, it } from "vitest"
import { supplySelectItemsForWallet } from "@/app/lib/action-system/resolve-borrow-context"

const WALLET = "0x00000000000000000000000000000000000000aa"

function market(id: string, spokeId: string, venue: string, name: string, chain = "Ethereum") {
  const [first, second] = name.split(" / ")
  return {
    id,
    spokeId,
    display: { name, venue, chain, feeTier: "0.01%", visuals: [{ symbol: first }, { symbol: second }] },
  }
}

const MARKETS = [
  market("v4-usdc-usdt", "uni-v4", "Uniswap v4", "USDC / USDT"),
  market("v4-weth-usdc", "uni-v4", "Uniswap v4", "WETH / USDC"),
  market("v3-usdc-usdt", "uni-v3", "Uniswap V3", "USDC / USDT"),
  market("aero-usdc-usdt", "aero", "Aerodrome Slipstream", "USDC / USDT", "Base"),
  market("loop-usdc-usdt", "uni-v4-loop", "Uniswap v4", "USDC / USDT"),
]

function session(lpUsd: Record<string, number>) {
  return {
    state: {
      markets: Object.fromEntries(MARKETS.map((entry) => [entry.id, entry])),
      accounts: {
        [WALLET]: {
          walletLpBalancesUsd6: Object.fromEntries(
            Object.entries(lpUsd).map(([id, usd]) => [id, BigInt(Math.round(usd * 1e6))]),
          ),
        },
      },
    },
    marketSummaries: MARKETS.map((entry) => ({
      id: entry.id,
      name: entry.display.name,
      venue: entry.display.venue,
      feeTier: entry.display.feeTier,
    })),
    collateralPools: [],
    getBorrowableAssetsForMarket: () => [],
    borrowableAssets: [],
  } as unknown as Parameters<typeof supplySelectItemsForWallet>[0]
}

const ids = (items: ReturnType<typeof supplySelectItemsForWallet>) => items.map((item) => item.id)

describe("supplySelectItemsForWallet", () => {
  const holdings = { "v4-weth-usdc": 50, "v3-usdc-usdt": 120, "aero-usdc-usdt": 80 }

  it("lists every market the wallet holds LP in when no market is pinned", () => {
    expect(ids(supplySelectItemsForWallet(session(holdings), WALLET))).toEqual([
      "v4-weth-usdc",
      "v3-usdc-usdt",
      "aero-usdc-usdt",
    ])
  })

  it("keeps only the pinned market's integration and venue", () => {
    expect(ids(supplySelectItemsForWallet(session(holdings), WALLET, "v4-usdc-usdt"))).toEqual(["v4-weth-usdc"])
    expect(ids(supplySelectItemsForWallet(session(holdings), WALLET, "v3-usdc-usdt"))).toEqual(["v3-usdc-usdt"])
    expect(ids(supplySelectItemsForWallet(session(holdings), WALLET, "aero-usdc-usdt"))).toEqual(["aero-usdc-usdt"])
  })

  it("returns nothing when the wallet holds no LP of the pinned venue", () => {
    expect(supplySelectItemsForWallet(session({ "v3-usdc-usdt": 120 }), WALLET, "v4-usdc-usdt")).toEqual([])
  })

  it("returns nothing for an unknown pinned market", () => {
    expect(supplySelectItemsForWallet(session(holdings), WALLET, "missing")).toEqual([])
  })

  it("offers the pinned pair's LP from another Spoke of the same venue, first", () => {
    expect(
      ids(supplySelectItemsForWallet(session({ "v4-weth-usdc": 50, "loop-usdc-usdt": 1979 }), WALLET, "v4-usdc-usdt")),
    ).toEqual(["loop-usdc-usdt", "v4-weth-usdc"])
  })
})
