import { describe, expect, it } from "vitest"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { loopCandidate, snapshotCandidates, umbrellaCandidate, type MarketSnapshotRowLike } from "../hot-market-candidates"

const noPrice = () => undefined

const row = (overrides: Partial<MarketSnapshotRowLike>): MarketSnapshotRowLike => ({
  scope: "lend",
  slug: "usdc",
  supplyApyPct: 5,
  suppliedUsd: 1_000_000,
  tvlUsd: 2_000_000,
  ...overrides,
})

// Josue (2 Dec 2026), R9: list pages rank every kind from the public rows, without hydrating other products' sessions.
describe("snapshotCandidates", () => {
  it("reads a Lend market as supply plus rewards APY over its deposits", () => {
    const [lend] = snapshotCandidates([row({ symbol: "USDC", hubLabel: "Ethereum Hub", rewardsApyPct: 0.22 })], noPrice)
    expect(lend).toMatchObject({
      id: "usdc",
      product: "lend",
      name: "USDC Lend",
      subtitle: "Ethereum Hub",
      tvlUsd: 1_000_000,
      active: true,
      href: "/lend/markets/usdc",
    })
    expect(lend.apyPct).toBeCloseTo(5.22)
  })

  it("reads a Borrow pool as its fee APY over its TVL, named by its pair and Spoke", () => {
    const [pool] = snapshotCandidates(
      [
        row({
          scope: "pool",
          slug: "weth-usdc-slipstream",
          visuals: [{ symbol: "WETH" }, { symbol: "USDC" }],
          spokeName: "Aerodrome Slipstream",
          supplyApyPct: 14.2,
        }),
      ],
      noPrice,
    )
    expect(pool).toMatchObject({
      product: "borrow",
      name: "WETH / USDC pool",
      subtitle: "Aerodrome Slipstream",
      apyPct: 14.2,
      tvlUsd: 2_000_000,
      href: "/borrow/markets/weth-usdc-slipstream",
    })
  })

  it("leaves out the Borrow asset rows and flags a depegged stablecoin", () => {
    expect(snapshotCandidates([row({ scope: "asset" })], noPrice)).toEqual([])
    const [lend] = snapshotCandidates([row({ symbol: "USDC" })], () => 0.9)
    expect(lend.depegged).toBe(true)
  })
})

describe("loop and Umbrella candidates", () => {
  it("names a Loop by its category and pair, at its net APY", () => {
    const market = {
      id: "weth-usdc--gho",
      category: "blue-chip",
      pairLabel: "WETH / USDC",
      token0: { symbol: "WETH" },
      token1: { symbol: "USDC" },
      debt: { symbol: "GHO" },
      netApyAtMax: 0.186,
      tvlUsd: 3_000_000,
      status: "active",
    } as unknown as LoopMarket
    expect(loopCandidate(market, noPrice)).toMatchObject({
      product: "loop",
      name: "Blue-chip Loop",
      subtitle: "WETH/USDC · GHO",
      href: "/loop/markets/weth-usdc--gho",
      active: true,
    })
    expect(loopCandidate(market, noPrice).apyPct).toBeCloseTo(18.6)
  })

  it("names an Umbrella market by its stake", () => {
    expect(
      umbrellaCandidate({ id: "gho", symbol: "GHO", apyPct: 7.8, tvlUsd: 25_000_000, active: true }, "Stake GHO", noPrice),
    ).toMatchObject({ product: "umbrella", name: "Umbrella", subtitle: "Stake GHO", apyPct: 7.8, href: "/umbrella" })
  })
})
