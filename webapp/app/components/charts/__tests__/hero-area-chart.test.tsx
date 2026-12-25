
import { describe, expect, it } from "vitest"
import { axisTicksUnderPill, buildHeroAreaGeometry, HERO_Y_PILL_CLEARANCE } from "../hero-area-chart"

describe("value axis labels under the value pill", () => {
  const series = Array.from({ length: 30 }, (_, index) => ({ time: index * 86_400_000, value: 900_000 + index * 5_000, label: `d${index}` }))
  const compactK = (value: number) => `$${(value / 1_000).toFixed(1)}K`
  const geometry = buildHeroAreaGeometry(series, 1_200, 310, "1M", compactK)

  it("hides the tick label the pill sits on and keeps the others", () => {
    const target = geometry.axisTicks[2]
    const covered = axisTicksUnderPill(geometry.axisTicks, target.y + 4)
    expect(covered.has(2)).toBe(true)
    expect(covered.size).toBe(1)
  })

  it("hides a label the pill only touches", () => {
    const target = geometry.axisTicks[1]
    expect(axisTicksUnderPill(geometry.axisTicks, target.y + HERO_Y_PILL_CLEARANCE - 1).has(1)).toBe(true)
    expect(axisTicksUnderPill(geometry.axisTicks, target.y + HERO_Y_PILL_CLEARANCE + 1).has(1)).toBe(false)
  })

  it("hides nothing without a pill", () => {
    expect(axisTicksUnderPill(geometry.axisTicks, null).size).toBe(0)
    expect(axisTicksUnderPill(geometry.axisTicks, undefined).size).toBe(0)
  })
})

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
