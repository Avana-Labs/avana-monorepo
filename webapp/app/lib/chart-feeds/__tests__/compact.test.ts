import { describe, expect, it } from "vitest"
import { buildRangeData, type ChartFeed } from "@/app/components/charts"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import {
  compactHeroFeed,
  compactHeroFeeds,
  expandHeroFeed,
  expandHeroFeeds,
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

  it("keeps the day labels of a 1D range that falls back to the last two days", () => {
    const feed = feedOf(dailySeries(40, (index) => 100 + index), "usdCompact")
    const wire = compactHeroFeed(feed)
    expect(isCompactChartFeed(wire) && wire.dayTimed).toBeFalsy()
    expect(expandHeroFeed(wire)).toEqual(feed)
    expect(expandHeroFeed(wire).rangeData["1D"].map((point) => point.label)).toEqual(["Dec 20", "Dec 21"])
  })

  it("keeps an empty 1D range empty and a short history's ranges whole", () => {
    const feed = feedOf(dailySeries(5, (index) => 10 + index), "percent", [])
    const wire = compactHeroFeed(feed)
    expect(isCompactChartFeed(wire)).toBe(true)
    const built = expandHeroFeed(wire)
    expect(built).toEqual(feed)
    expect(built.rangeData["1D"]).toEqual([])
    expect(built.rangeData["1Y"]).toHaveLength(5)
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

  it("is a fraction of the size of the feed it stands for", () => {
    const feed = feedOf(
      dailySeries(460, (index) => 65.92999378752094 + Math.sin(index) * 3),
      "percent",
    )
    const whole = JSON.stringify(feed).length
    const compact = JSON.stringify(compactHeroFeed(feed)).length
    expect(compact).toBeLessThan(whole / 8)
  })

  it("leaves a feed that is not daily slices as it is", () => {
    const demo: ChartFeed = {
      headlineValue: "$1.00",
      headlineDelta: "0.00%",
      deltaTone: "positive",
      rangeData: buildRangeData(100, 4),
      valueFormat: "usd",
    }
    expect(compactHeroFeed(demo)).toBe(demo)
    expect(expandHeroFeed(demo)).toBe(demo)
  })
})

describe("compactHeroFeeds", () => {
  it("carries the feeds a page has and nothing for the ones it lacks", () => {
    const heroFeed = feedOf(dailySeries(30, (index) => 1000 + index), "usdCompact")
    const heroUtilizationFeed = feedOf(dailySeries(30, (index) => 40 + index / 10), "percent")
    const wire = compactHeroFeeds({ heroFeed, heroUtilizationFeed })
    expect(Object.keys(wire).sort()).toEqual(["heroFeed", "heroUtilizationFeed"])
    expect(expandHeroFeeds(wire)).toEqual({ heroFeed, heroUtilizationFeed })
    expect(expandHeroFeeds({})).toEqual({})
  })
})
