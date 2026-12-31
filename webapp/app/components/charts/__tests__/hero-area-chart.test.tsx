
import { describe, expect, it } from "vitest"
import { axisTicksUnderPill, buildHeroAreaGeometry, dateLabelSpace, HERO_Y_PILL_CLEARANCE } from "../hero-area-chart"
import { heroAxisFormatter } from "../market-hero-chart"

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

describe("percent axis labels", () => {
  const percentAxis = (values: number[]) =>
    buildHeroAreaGeometry(
      values.map((value, index) => ({ time: index * 86_400_000, value, label: `d${index}` })),
      1_200,
      310,
      "1M",
      heroAxisFormatter("percent", false),
    ).axisTicks.map((tick) => tick.label)

  it("gives every tick one precision on an axis that crosses 10%", () => {
    const labels = percentAxis([12, 18, 25, 31])
    expect(labels.some((label) => /\./.test(label))).toBe(false)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it("keeps one decimal on an axis under 10%", () => {
    expect(percentAxis([1.2, 1.8, 2.4]).every((label) => /\.\d%$/.test(label))).toBe(true)
  })
})

describe("date axis labels", () => {
  const months = ["2026年5月", "2026年6月", "2026年7月", "2026年8月", "2026年9月", "2026年10月", "2026年11月", "2026年12月"]
  const series = Array.from({ length: 240 }, (_, index) => ({
    time: index * 86_400_000,
    value: 100 + index,
    label: months[Math.floor(index / 30)]!,
  }))
  const extent = (label: string) => [...label].reduce((width, char) => width + (/[\u3000-\u9fff]/.test(char) ? 12 : 6.5), 0)

  it.each([375, 768, 1_280])("never lets Japanese month labels run together at %ipx", (width) => {
    const ticks = buildHeroAreaGeometry(series, width, 310, "All").xAxisTicks
    expect(ticks.length).toBeGreaterThan(1)
    const spans = ticks.map((tick) => {
      const w = extent(tick.label)
      const start = tick.anchor === "start" ? tick.x : tick.anchor === "middle" ? tick.x - w / 2 : tick.x - w
      return [start, start + w] as const
    })
    for (let index = 1; index < spans.length; index += 1) expect(spans[index]![0]).toBeGreaterThan(spans[index - 1]![1])
  })

  it("drops a short month's label rather than print it into the next one", () => {
    const short = Array.from({ length: 84 }, (_, index) => ({
      time: index * 86_400_000,
      value: 100 + index,
      label: index < 12 ? "2026年9月" : index < 24 ? "2026年10月" : "2026年11月",
    }))
    const ticks = buildHeroAreaGeometry(short, 375, 310, "All").xAxisTicks
    const spans = ticks.map((tick) => {
      const w = extent(tick.label)
      const start = tick.anchor === "start" ? tick.x : tick.anchor === "middle" ? tick.x - w / 2 : tick.x - w
      return [start, start + w] as const
    })
    for (let index = 1; index < spans.length; index += 1) expect(spans[index]![0]).toBeGreaterThan(spans[index - 1]![1])
  })

  it("keeps the room English dates had between middle labels", () => {
    expect(dateLabelSpace({ x: 0, label: "Sep 26", anchor: "middle" }, { x: 0, label: "Nov 26", anchor: "middle" })).toBe(54)
  })
})
