import { describe, expect, it } from "vitest"
import { chartStart, fundedPoints, pointsInRange, rangeLine, rangeStart } from "../chart/combo-chart-model"
import { heroGreeting, shortGreeting } from "../chart/hero-greeting"
import { portfolioChartFeed } from "../chart/portfolio-feed"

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
    expect(timesAndValues(rangeLine([], 1_250, start, NOW, label))).toEqual([
      [start, 1_250],
      [NOW, 1_250],
    ])
  })

  it("draws no line without history or a live value (no debt, no health factor)", () => {
    expect(rangeLine([], null, NOW - 30 * DAY, NOW, label)).toEqual([])
  })

  it("ends recorded history on today's value, the point before the range moved to its start", () => {
    const history = [point(NOW - 40 * DAY, 100), point(NOW - 10 * DAY, 200)]
    expect(timesAndValues(rangeLine(history, 250, NOW - 30 * DAY, NOW, label))).toEqual([
      [NOW - 30 * DAY, 100],
      [NOW - 10 * DAY, 200],
      [NOW, 250],
    ])
    expect(timesAndValues(pointsInRange([point(NOW - 90 * DAY, 7)], "1W", NOW))).toEqual([[NOW - 7 * DAY, 7]])
  })

  // S7-119: a wallet of a few hours fills the chart with them: no climb from nothing, no lines squeezed at the right.
  it("starts at the first real point when the history starts inside the range, with nothing invented before it", () => {
    const history = [point(NOW - DAY / 2, 200_000), point(NOW - DAY / 4, 218_000)]
    const start = chartStart("1W", NOW, history)
    expect(start).toBe(NOW - DAY / 2)
    expect(timesAndValues(rangeLine(history, 218_025, start, NOW, label))).toEqual([
      [NOW - DAY / 2, 200_000],
      [NOW - DAY / 4, 218_000],
      [NOW, 218_025],
    ])
  })

  it("keeps the range's start when the history reaches past it", () => {
    expect(chartStart("1D", NOW, [point(NOW - 3 * DAY, 5)])).toBe(NOW - DAY)
    expect(chartStart("1W", NOW, [])).toBe(NOW - 7 * DAY)
  })

  it("starts net value once the wallet is funded: not at its empty or gas-only first hours", () => {
    const history = [point(NOW - DAY / 2, 0), point(NOW - DAY / 3, 150), point(NOW - DAY / 4, 218_000)]
    expect(fundedPoints(history, 218_025).map((entry) => entry.value)).toEqual([218_000])
    // A small balance held for more than a day is history, and a wallet emptied today keeps its past.
    expect(fundedPoints([point(NOW - 9 * DAY, 150), point(NOW - DAY, 218_000)], 218_025)).toHaveLength(2)
    expect(fundedPoints([point(NOW - 9 * DAY, 150)], 0)).toHaveLength(1)
    expect(fundedPoints([point(NOW - DAY, 0)], 100)).toEqual([])
  })

  it("starts All at the earliest recorded point of any line, a month back without any", () => {
    expect(rangeStart("All", NOW, [[point(NOW - 90 * DAY, 1)], [point(NOW - 200 * DAY, 2)]])).toBe(NOW - 200 * DAY)
    expect(rangeStart("All", NOW, [[], []])).toBe(NOW - 30 * DAY)
  })
})

// P18: the hero uses the detail pages' chart; each range ends on today's figure and an empty line runs flat.
describe("portfolioChartFeed", () => {
  it("gives every range its points, ending on today's value, and carries the meta and format", () => {
    const feed = portfolioChartFeed({
      history: [point(NOW - 2 * DAY, 1_000)],
      today: 1_100,
      valueFormat: "usd",
      nowMs: NOW,
      meta: "Net APY 2.23%",
    })
    expect(Object.keys(feed.rangeData).sort()).toEqual(["1D", "1M", "1W", "1Y", "3M", "All"])
    expect(feed.rangeData["1D"].at(-1)?.value).toBe(1_100)
    expect(feed.rangeData["1D"][0]?.value).toBe(1_000)
    expect(feed.headlineMeta).toBe("Net APY 2.23%")
    expect(feed.valueFormat).toBe("usd")
  })

  // S7-16: "▲ $224,149.43" was the whole net value of a wallet funded an hour ago.
  it("never reads the whole balance as the day's change of a wallet funded today", () => {
    for (const history of [
      [point(NOW - DAY / 24, 0)],
      [point(NOW - DAY / 24, 0), point(NOW - DAY / 48, 224_100)],
      [point(NOW - DAY / 24, 150), point(NOW - DAY / 48, 224_100)],
      [point(NOW - DAY / 24, 150)],
    ]) {
      const points = portfolioChartFeed({ history, today: 224_149, valueFormat: "usd", nowMs: NOW }).rangeData["1D"]
      expect(points.at(-1)!.value - points[0]!.value).toBeLessThan(100)
    }
  })

  it("draws a line with no history flat at today's value in every range", () => {
    const feed = portfolioChartFeed({ history: [], today: 42, valueFormat: "usd", nowMs: NOW })
    for (const points of Object.values(feed.rangeData)) {
      expect(points.map((entry) => entry.value)).toEqual([42, 42])
    }
  })
})

describe("heroGreeting", () => {
  const t = (key: string) => key

  it("greets by the local time of day, with the first name when there is one", () => {
    expect(heroGreeting("QA Tester", new Date(2026, 11, 2, 9), t)).toBe("Good morning, QA")
    expect(heroGreeting(null, new Date(2026, 11, 2, 14), t)).toBe("Good afternoon")
    expect(heroGreeting("QA", new Date(2026, 11, 2, 19), t)).toBe("Good evening, QA")
    expect(heroGreeting("  ", new Date(2026, 11, 2, 23), t)).toBe("Good evening")
    // S7-97: what a narrow column shows instead of a cut name.
    expect(shortGreeting("Bartholome", t)).toBe("Hi, Bartholome")
    expect(shortGreeting(null, t)).toBeNull()
  })
})
