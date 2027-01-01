import { describe, expect, it } from "vitest"
import type { Digest } from "@/app/components/site-chrome/notification-digest"
import { portfolioBrief, withPortfolioBrief } from "../portfolio-brief"

// The drawer read "AAVE / GHO is your best performer at 9.39% APY" and "earned about $34.29"
// while the Loop tab showed AAVE/GHO at 25.59% and ETH/GHO at 44.79%, on $300K supplied at 4.82% and $250K of loops.
describe("portfolioBrief", () => {
  const supplies = [{ subject: "USDT", valueUsd: 300_000, apyPct: 4.82, href: "/earn/assets/usdt" }]
  const loops = [
    { subject: "AAVE / GHO", equityUsd: 100_000, netApyPct: 25.59, href: "/leverage/markets/aave-gho" },
    { subject: "ETH / GHO", equityUsd: 150_000, netApyPct: 44.79, href: "/leverage/markets/eth-gho" },
  ]

  it("earns a day of the Earn deposits' own rates, as Total earnings counts them", () => {
    const { earnedUsd } = portfolioBrief(supplies, loops)
    expect(earnedUsd).toBeCloseTo((300_000 * 4.82) / 100 / 365, 6)
  })

  // The bell said "$158.41 in the last 24 hours" beside Total earnings of $108.95.
  it("never counts more than a deposit has earned in all", () => {
    const young = [{ ...supplies[0]!, earnedUsd: 12.5 }]
    expect(portfolioBrief(young, loops).earnedUsd).toBeCloseTo(12.5, 6)
  })

  it("names the best paying position at the rate its tab shows", () => {
    expect(portfolioBrief(supplies, loops).best).toEqual({ subject: "ETH / GHO", apyPct: 44.79, href: "/leverage/markets/eth-gho" })
  })

  it("knows nothing without a deposit or a loop, and never counts a losing loop as earnings", () => {
    expect(portfolioBrief([], [])).toEqual({ earnedUsd: null, best: null })
    const losing = portfolioBrief([], [{ subject: "X / Y", equityUsd: 1_000, netApyPct: -5, href: "/x" }])
    expect(losing.earnedUsd).toBeNull()
  })

  it("replaces only the brief's earnings and best performer", () => {
    const digest = {
      name: null,
      brief: { periodMs: 1, netValueUsd: null, changeUsd: null, earnedUsd: 34.29, best: null, rateMoves: [] },
      needs: [],
      watch: [],
      critical: null,
    } as unknown as Digest
    const next = withPortfolioBrief(digest, portfolioBrief(supplies, loops))
    expect(next.brief.earnedUsd).not.toBe(34.29)
    expect(next.brief.best?.apyPct).toBe(44.79)
    expect(next.brief.periodMs).toBe(1)
    expect(next.needs).toBe(digest.needs)
  })
})
