import { describe, expect, it } from "vitest"
import { formatChartValue, type ChartFeed } from "@/app/components/charts"
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { withPledgedTip } from "@/app/lib/chart-feeds"
import { compactHeroFeeds, expandHeroFeeds } from "@/app/lib/chart-feeds/compact"

// 23 Dec QA: Borrow's GHO/USDC 3-37 read $417.81K in the list and $417.80K on its page. One reading: the list row
// comes whole-dollar rounded (417,805, services/convex `listRow`), the chart's last sample does not (417,804.96).
// The page's chart, and Key Statistics after it, now end at the list row's figure.

const LAST = 417_804.9629

function pledgedFeed(): ChartFeed {
  const points = [
    { time: Date.parse("2026-12-21T00:00:00Z"), value: 429_900, label: "Dec 21" },
    { time: Date.parse("2026-12-23T00:00:00Z"), value: LAST, label: "Dec 23" },
  ]
  return {
    headlineValue: formatChartValue("usdCompact", LAST),
    headlineDelta: "2.81%",
    deltaTone: "negative",
    rangeData: { "1D": points.slice(-1), "1W": points, "1M": points, "3M": points, "1Y": points, All: points },
    valueFormat: "usdCompact",
  }
}

describe("a Borrow pool page's Total Pledged reads the list row", () => {
  it("before: the two figures print apart", () => {
    expect(formatChartValue("usdCompact", LAST)).not.toBe(formatChartValue("usdCompact", 417_805))
  })

  it("the chart's headline and latest point are the list row's, through the page's compact wire", () => {
    const feeds = withPledgedTip({ heroFeed: pledgedFeed() }, 417_805)
    const page = expandHeroFeeds(compactHeroFeeds(feeds))
    expect(page.heroFeed?.headlineValue).toBe(formatChartValue("usdCompact", 417_805))
    expect(page.heroFeed?.rangeData.All.at(-1)?.value).toBe(417_805)
    expect(page.heroFeed?.rangeData["1D"].at(-1)?.value).toBe(417_805)
    // The list cell's own formatter prints the same figure.
    expect(formatCompactUsd(417_805)).toBe("$417.81K")
    expect(page.heroFeed?.headlineValue).toBe("$417.81K")
    // The history before the tip stays.
    expect(page.heroFeed?.rangeData.All[0]?.value).toBe(429_900)
  })

  it("without a list row the chart stays as stored", () => {
    const feeds = { heroFeed: pledgedFeed() }
    expect(withPledgedTip(feeds, undefined)).toBe(feeds)
    expect(withPledgedTip(feeds, 0)).toBe(feeds)
  })
})
