import { describe, expect, it } from "vitest"
import { pointsInRange, rangeLine, rangeStart } from "../chart/combo-chart-model"
import { heroGreeting } from "../chart/hero-greeting"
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

  // Josue (17 Dec, "where is the chart?"): a wallet whose history starts today drew 5 points in the last 3 px of 1W.
  it("draws a history that starts inside the range from the range's start, at 0 before its first record", () => {
    const history = [point(NOW - DAY / 2, 4_000), point(NOW - DAY / 4, 218_000)]
    expect(timesAndValues(rangeLine(history, 218_025, "1W", NOW - 7 * DAY, NOW, label, 0))).toEqual([
      [NOW - 7 * DAY, 0],
      [NOW - DAY / 2, 4_000],
      [NOW - DAY / 4, 218_000],
      [NOW, 218_025],
    ])
    // A health factor has no value before its first record: its line starts where it was first known.
    expect(rangeLine(history, 2, "1W", NOW - 7 * DAY, NOW, label)[0]!.time).toBe(NOW - DAY / 2)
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
  })
})
