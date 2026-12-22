import { describe, expect, it } from "vitest"
import {
  buildLoopFeatured,
  buildLoopHeroMetrics,
  loopNetApy,
  loopNetApySeries,
  loopRateHistoryKey,
  selectLoopFeatured,
} from "@/app/lib/loop-system/read-model"
import type { LoopCategory } from "@/app/lib/loop-system/categories"
import type { LoopMarket } from "@/app/lib/loop-system/types"

const DAY = 86_400
const NOW = 100 * DAY

function market(id: string, category: LoopCategory | null, netApyAtMax: number, status: "active" | "paused" = "active") {
  return {
    id,
    category,
    netApyAtMax,
    status,
    pairLabel: "USDC / USDT",
    token0: { symbol: "USDC" },
    token1: { symbol: "USDT" },
    debt: { symbol: "GHO", reserveId: "7", borrowApy: 0.04 },
    maxLeverage: 5,
    swapFeeApr: 0.1,
    bands: [{ slug: `${id}-band`, maxLeverage: 5, swapFeeApr: 0.1 }],
  } as unknown as LoopMarket
}

describe("Loop Featured selection", () => {
  it("takes the best Net APY of each category first, then the rest by Net APY, at most six", () => {
    const markets = [
      market("s1", "stable", 0.05),
      market("s2", "stable", 0.3),
      market("b1", "blue-chip", 0.2),
      market("b2", "blue-chip", 0.25),
      market("m1", "smart", 0.01),
      market("s3", "stable", 0.28),
      market("b3", "blue-chip", 0.22),
      market("p1", "stable", 0.9, "paused"),
    ]
    expect(selectLoopFeatured(markets).map((entry) => entry.id)).toEqual(["s2", "b2", "m1", "s3", "b3", "b1"])
  })
})

describe("Loop hero metrics", () => {
  it("counts a pool's TVL once over its debt markets and averages the table's Net APY and leverage columns", () => {
    const row = (id: string, poolSlug: string, tvlUsd: number, netApyAtMax: number, maxLeverage: number) =>
      ({ ...market(id, "stable", netApyAtMax), chainId: 1, poolSlug, tvlUsd, maxLeverage }) as unknown as LoopMarket
    const metrics = buildLoopHeroMetrics([
      row("a--gho", "a", 30_000, 0.1, 5),
      row("a--usdc", "a", 30_000, 0.02, 5),
      row("b--gho", "b", 10_000, 0.06, 2),
    ])
    expect(metrics.totalLiquidityUsd).toBe(40_000)
    expect(metrics.averageMaxApy).toBeCloseTo(0.06, 9)
    expect(metrics.averageMaxLeverage).toBeCloseTo(4, 9)
  })
})

describe("Loop Net APY series", () => {
  it("combines each stored rate point with the table's formula at max leverage, ending at the current value", () => {
    const points = [
      { t: NOW - 2 * DAY, swapFeeAprPct: 10, borrowAprPct: 4 },
      { t: NOW - DAY, swapFeeAprPct: 12, borrowAprPct: 5 },
    ]
    const series = loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.31 }, points, NOW)
    expect(series.seeded).toBe(false)
    expect(series.timestamps).toEqual([NOW - 2 * DAY, NOW - DAY, NOW])
    // The stored borrow rate is an APR: the series nets its APY, as the table's Net APY does (F5).
    expect(series.values[0]).toBeCloseTo(loopNetApy(0.1, Math.expm1(0.04), 5) * 100, 9) // 10 × 5 − 4.08 × 4
    expect(series.values[1]).toBeCloseTo(60 - Math.expm1(0.05) * 400, 9) // 12 × 5 − 5.13 × 4
    expect(series.values[2]).toBeCloseTo(31, 9)
  })

  it("averages each day's points into one, stamped at the day's last point", () => {
    const dayStart = Math.floor((NOW - 2 * DAY) / DAY) * DAY
    const points = [
      { t: dayStart + 3600, swapFeeAprPct: 10, borrowAprPct: 4 },
      { t: dayStart + 7200, swapFeeAprPct: 12, borrowAprPct: 5 },
    ]
    const series = loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.31 }, points, NOW)
    expect(series.timestamps).toEqual([dayStart + 7200, NOW])
    expect(series.values[0]).toBeCloseTo((50 - Math.expm1(0.04) * 400 + 60 - Math.expm1(0.05) * 400) / 2, 9)
  })

  it("holds the current value flat over the last 7 days, marked seeded, until a stored point exists", () => {
    const series = loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.12 }, [], NOW)
    expect(series.seeded).toBe(true)
    expect(series.timestamps[0]).toBe(NOW - 7 * DAY)
    expect(series.timestamps.at(-1)).toBe(NOW)
    expect(new Set(series.values)).toEqual(new Set([12]))
  })

  it("keeps points stamped on a chain clock that runs ahead of this machine's", () => {
    const ahead = NOW + 33 * DAY
    const points = [
      { t: ahead - 2 * DAY, swapFeeAprPct: 10, borrowAprPct: 4 },
      { t: ahead - DAY, swapFeeAprPct: 12, borrowAprPct: 5 },
    ]
    const series = loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.31 }, points, NOW)
    expect(series.seeded).toBe(false)
    expect(series.timestamps).toEqual([ahead - 2 * DAY, ahead - DAY, ahead - DAY + 1])
  })

  it("reads each featured market's history by its quoted band and debt reserve", () => {
    const rates = new Map([[loopRateHistoryKey("a-band", "7"), [{ t: NOW - DAY, swapFeeAprPct: 10, borrowAprPct: 4 }]]])
    const [a, b] = buildLoopFeatured([market("a", "stable", 0.3), market("b", "blue-chip", 0.2)], rates, NOW)
    expect(a).toMatchObject({ marketId: "a", href: "/loop/markets/a", netApyPct: 30, debtSymbol: "GHO" })
    expect(a!.series).toMatchObject({ seeded: false, timestamps: [NOW - DAY, NOW] })
    expect(b!.series.seeded).toBe(true)
  })
})
