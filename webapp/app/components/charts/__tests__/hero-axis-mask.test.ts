import { describe, expect, it } from "vitest"
import { heroAxisFormatter, HERO_AXIS_MASK } from "@/app/components/charts/market-hero-chart"

describe("hero chart Y-axis privacy mask", () => {
  it("masks the axis labels when amounts are hidden", () => {
    const fmt = heroAxisFormatter("usdCompact", true)
    expect(fmt(40700)).toBe(HERO_AXIS_MASK)
    expect(fmt(1_234_567)).toBe(HERO_AXIS_MASK)
  })
})
