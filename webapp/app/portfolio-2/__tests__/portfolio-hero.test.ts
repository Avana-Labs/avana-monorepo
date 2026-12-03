import { describe, expect, it } from "vitest"
import { pointsInRange, rangeLine, rangeStart, todayNetValueChange } from "../chart/combo-chart-model"
import { heroGreeting } from "../chart/hero-greeting"

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 2, 12)
const label = (time: number) => String(time)
const point = (time: number, value: number) => ({ time, value, label: label(time) })
const timesAndValues = (points: readonly { time: number; value: number }[]) => points.map((entry) => [entry.time, entry.value])

// Josue (2 Dec 2026): the chart always draws; a line without history is flat at today's value across the range.
describe("rangeLine", () => {
  it("draws a line with nothing recorded flat at today's value from the range's start", () => {
    const start = rangeStart("1M", NOW, [[]])
    expect(start).toBe(NOW - 30 * DAY)
    expect(timesAndValues(rangeLine([], 1_250, "1M", start, NOW, label))).toEqual([
      [start, 1_250],
      [NOW, 1_250],
    ])
  })

  it("draws no line without history or a live value (no debt, no health factor)", () => {
    expect(rangeLine([], null, "1M", NOW - 30 * DAY, NOW, label)).toEqual([])
  })

  it("ends recorded history on today's value, the point before the range moved to its start", () => {
    const history = [point(NOW - 40 * DAY, 100), point(NOW - 10 * DAY, 200)]
    expect(timesAndValues(rangeLine(history, 250, "1M", NOW - 30 * DAY, NOW, label))).toEqual([
      [NOW - 30 * DAY, 100],
      [NOW - 10 * DAY, 200],
      [NOW, 250],
    ])
    expect(timesAndValues(pointsInRange([point(NOW - 90 * DAY, 7)], "1W", NOW))).toEqual([[NOW - 7 * DAY, 7]])
  })

  it("starts All at the earliest recorded point of any line, a month back without any", () => {
    expect(rangeStart("All", NOW, [[point(NOW - 90 * DAY, 1)], [point(NOW - 200 * DAY, 2)]])).toBe(NOW - 200 * DAY)
    expect(rangeStart("All", NOW, [[], []])).toBe(NOW - 30 * DAY)
  })
})

// Josue (2 Dec 2026): v4's "▲ $x (y%) Today" against the last net value at least a day old.
describe("todayNetValueChange", () => {
  it("measures the live net value against the last point at least a day old", () => {
    const history = [point(NOW - 3 * DAY, 900), point(NOW - 2 * DAY, 1_000), point(NOW - 12 * 3_600_000, 5_000)]
    const change = todayNetValueChange(history, 1_100, NOW)
    expect(change?.amountUsd).toBeCloseTo(100)
    expect(change?.pct).toBeCloseTo(10)
  })

  it("is null without a point a day old", () => {
    expect(todayNetValueChange([point(NOW - 3_600_000, 1_000)], 1_100, NOW)).toBeNull()
    expect(todayNetValueChange([], 1_100, NOW)).toBeNull()
  })

  it("gives no percentage from a zero net value", () => {
    expect(todayNetValueChange([point(NOW - 2 * DAY, 0)], 50, NOW)).toEqual({ amountUsd: 50, pct: null })
  })
})

describe("heroGreeting", () => {
  const t = (key: string) => key

  it("greets by the local time of day, with the first name when there is one", () => {
    expect(heroGreeting("QA Tester", new Date(2026, 11, 2, 9), t)).toBe("Good morning, QA")
    expect(heroGreeting(null, new Date(2026, 11, 2, 14), t)).toBe("Good afternoon")
    expect(heroGreeting("QA", new Date(2026, 11, 2, 19), t)).toBe("Good evening, QA")
    expect(heroGreeting("  ", new Date(2026, 11, 2, 23), t)).toBe("Good evening")
  })
})
