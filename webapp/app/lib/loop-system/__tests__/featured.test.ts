import { describe, expect, it } from "vitest"
import { buildLoopHeroMetrics, loopNetApy, loopNetApySeries } from "@/app/lib/loop-system/read-model"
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
    // The stored borrow rate is an APR: the series nets its APY, as the table's Net APY does.
    expect(series.values[0]).toBeCloseTo(loopNetApy(0.1, Math.expm1(0.04), 5) * 100, 9) // 10 × 5 − 4.08 × 4
    expect(series.values[1]).toBeCloseTo(60 - Math.expm1(0.05) * 400, 9) // 12 × 5 − 5.13 × 4
    expect(series.values[2]).toBeCloseTo(31, 9)
  })
})
