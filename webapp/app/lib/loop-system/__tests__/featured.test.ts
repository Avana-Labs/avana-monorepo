import { describe, expect, it } from "vitest"
import {
  buildLoopFeatured,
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

describe("Loop Net APY series", () => {
  it("combines each stored rate point with the table's formula at max leverage, ending at the current value", () => {
    const points = [
      { t: NOW - 2 * DAY, swapFeeAprPct: 10, borrowAprPct: 4 },
      { t: NOW - DAY, swapFeeAprPct: 12, borrowAprPct: 5 },
    ]
    const series = loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.31 }, points, NOW)
    expect(series.seeded).toBe(false)
    expect(series.timestamps).toEqual([NOW - 2 * DAY, NOW - DAY, NOW])
    expect(series.values[0]).toBeCloseTo(loopNetApy(0.1, 0.04, 5) * 100, 9) // 10 × 5 − 4 × 4 = 34 %
    expect(series.values[1]).toBeCloseTo(40, 9) // 12 × 5 − 5 × 4
    expect(series.values[2]).toBeCloseTo(31, 9)
  })

  it("holds the current value flat over the last 7 days, marked seeded, until a stored point exists", () => {
    const series = loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.12 }, [], NOW)
    expect(series.seeded).toBe(true)
    expect(series.timestamps[0]).toBe(NOW - 7 * DAY)
    expect(series.timestamps.at(-1)).toBe(NOW)
    expect(new Set(series.values)).toEqual(new Set([12]))
    // A point at or after `now` is not history.
    expect(loopNetApySeries({ maxLeverage: 5, netApyAtMax: 0.12 }, [{ t: NOW, swapFeeAprPct: 1, borrowAprPct: 1 }], NOW).seeded).toBe(true)
  })

  it("reads each featured market's history by its quoted band and debt reserve", () => {
    const rates = new Map([[loopRateHistoryKey("a-band", "7"), [{ t: NOW - DAY, swapFeeAprPct: 10, borrowAprPct: 4 }]]])
    const [a, b] = buildLoopFeatured([market("a", "stable", 0.3), market("b", "blue-chip", 0.2)], rates, NOW)
    expect(a).toMatchObject({ marketId: "a", href: "/loop/markets/a", netApyPct: 30, debtSymbol: "GHO" })
    expect(a!.series).toMatchObject({ seeded: false, timestamps: [NOW - DAY, NOW] })
    expect(b!.series.seeded).toBe(true)
  })
})
