import { describe, expect, it } from "vitest"
import { type ChartFeed } from "@/app/components/charts"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import {
  compactHeroFeed,
  expandHeroFeed,
  isCompactChartFeed,
} from "@/app/lib/chart-feeds/compact"

const DAY_MS = 86_400_000

/** `count` daily points ending on 21 Dec 2026, as services/convex serves them. */
function dailySeries(count: number, value: (index: number) => number) {
  const end = Date.UTC(2026, 11, 21)
  return Array.from({ length: count }, (_, index) => ({
    t: new Date(end - (count - 1 - index) * DAY_MS).toISOString().slice(0, 10),
    v: value(index),
  }))
}

/** 25 hourly points over the last day. */
function hourlySeries(value: (index: number) => number) {
  const end = Date.UTC(2026, 11, 21, 9)
  return Array.from({ length: 25 }, (_, index) => ({
    t: new Date(end - (24 - index) * 3_600_000).toISOString(),
    v: value(index),
  }))
}

function feedOf(...args: Parameters<typeof buildHeroFeedFromConvexSeries>): ChartFeed {
  const feed = buildHeroFeedFromConvexSeries(...args)
  if (!feed) throw new Error("expected a feed")
  return feed
}

describe("compactHeroFeed", () => {
  it("builds every range back exactly: the days, the values and the labels", () => {
    const feed = feedOf(
      dailySeries(460, (index) => 5_000_000 + index * 1234),
      "usdCompact",
      hourlySeries((index) => 5_500_000 + index * 10),
    )
    const wire = compactHeroFeed(feed)
    expect(isCompactChartFeed(wire)).toBe(true)
    expect(expandHeroFeed(wire)).toEqual(feed)
    // The intraday day reads as times of day, the other ranges as days and months.
    expect(expandHeroFeed(wire).rangeData["1D"][0].label).toMatch(/^\d{1,2}:00\s[AP]M$/)
    expect(expandHeroFeed(wire).rangeData["1W"].map((point) => point.label).at(-1)).toBe("Dec 21")
    expect(expandHeroFeed(wire).rangeData.All[0].label).toBe("Sep 2025")
  })

  it("sends each value at ten significant digits, the headline untouched", () => {
    const feed = feedOf(
      dailySeries(91, (index) => 35.27225215152837 + index / 7),
      "percent",
    )
    const built = expandHeroFeed(compactHeroFeed(feed))
    expect(built.headlineValue).toBe(feed.headlineValue)
    expect(built.headlineDelta).toBe(feed.headlineDelta)
    expect(built.rangeData.All[0].value).toBe(35.27225215)
    for (const [index, point] of built.rangeData.All.entries()) {
      expect(point.value).toBeCloseTo(feed.rangeData.All[index].value, 6)
      expect(point.time).toBe(feed.rangeData.All[index].time)
      expect(point.label).toBe(feed.rangeData.All[index].label)
    }
  })
})
