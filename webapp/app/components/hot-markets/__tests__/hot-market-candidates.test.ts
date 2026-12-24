import { describe, expect, it } from "vitest"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { lendSessionCandidate, loopCandidate, snapshotCandidates, umbrellaCandidate, type MarketSnapshotRowLike } from "../hot-market-candidates"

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
  it("reads a Lend market as its supply APY over its deposits, the figure Earn shows (rewards not added)", () => {
    const [lend] = snapshotCandidates([row({ symbol: "USDC", hubLabel: "Ethereum Hub", rewardsApyPct: 0.22 })], noPrice)
    expect(lend).toMatchObject({
      id: "usdc",
      product: "lend",
      name: "USDC",
      tvlUsd: 1_000_000,
      active: true,
      href: "/earn/assets/usdc",
    })
    expect(lend.apyPct).toBeCloseTo(5)
  })

  // QA 23 Dec: For you's Deposit card shows the row's base APY with its green "+X%", as Earn does.
  it("carries a Lend market's base Deposit APY and its risk premium apart, from both sources", () => {
    const [lend] = snapshotCandidates([row({ symbol: "GHO", supplyApyPct: 5.05, riskPremiumApyPct: 0.99 })], noPrice)
    expect(lend).toMatchObject({ apyPct: 4.06, premiumPct: 0.99 })
    const session = lendSessionCandidate(
      "gho",
      { asset: { symbol: "GHO" }, supplyApy: 0.0505, riskPremiumApy: 0.0099, totalSupplied: 1, assetPriceUsd: 1, status: "active" },
      noPrice,
    )
    expect(session).toMatchObject({ apyPct: 4.06, premiumPct: 0.99 })
  })

  it("reads a Borrow pool as its fee APY over its TVL, named by its pair alone", () => {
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
      name: "WETH/USDC",
      apyPct: expect.closeTo(Math.expm1(0.142) * 100, 10),
      tvlUsd: 2_000_000,
      href: "/borrow/collateral/weth-usdc-slipstream",
    })
  })

  it("leaves out the Borrow asset rows and flags a depegged stablecoin", () => {
    expect(snapshotCandidates([row({ scope: "asset" })], noPrice)).toEqual([])
    const [lend] = snapshotCandidates([row({ symbol: "USDC" })], () => 0.9)
    expect(lend.depegged).toBe(true)
  })
})

describe("loop and Umbrella candidates", () => {
  it("names a Loop by its pair alone, at its net APY", () => {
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
      name: "WETH/USDC",
      href: "/loop/markets/weth-usdc--gho",
      active: true,
    })
    expect(loopCandidate(market, noPrice).apyPct).toBeCloseTo(18.6)
  })

  it("names an Umbrella market by its staked token", () => {
    expect(
      umbrellaCandidate({ id: "gho", symbol: "GHO", apyPct: 7.8, tvlUsd: 25_000_000, active: true }, noPrice),
    ).toMatchObject({ product: "umbrella", name: "GHO", apyPct: 7.8, href: "/umbrella" })
  })
})
