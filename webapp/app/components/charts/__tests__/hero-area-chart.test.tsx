
import { describe, expect, it } from "vitest"
import { buildHeroAreaGeometry } from "../hero-area-chart"

describe("HeroAreaChart", () => {

  it("widens a flat series' auto bounds until the y-axis labels differ", () => {
    const flat = Array.from({ length: 30 }, (_, index) => ({ time: index * 86_400_000, value: 44_200 + (index % 3), label: `d${index}` }))
    const compactK = (value: number) => `$${(value / 1_000).toFixed(1)}K`
    const geometry = buildHeroAreaGeometry(flat, 900, 310, "1M", compactK)
    const labels = geometry.axisTicks.map((tick) => tick.label)
    expect(labels.length).toBeGreaterThan(1)
    expect(new Set(labels).size).toBe(labels.length)
    expect(geometry.min).toBeLessThanOrEqual(44_200)
    expect(geometry.max).toBeGreaterThanOrEqual(44_202)
  })
})
