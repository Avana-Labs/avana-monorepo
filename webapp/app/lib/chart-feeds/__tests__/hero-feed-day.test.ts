import { describe, expect, it } from "vitest"
import { buildHeroFeedFromConvexSeries } from ".."

const days = [
  { t: "2026-12-24", v: 100 },
  { t: "2026-12-25", v: 110 },
  { t: "2026-12-26", v: 120 },
]

// 1D drew yesterday's and today's daily points as a straight line, its axis "Dec 25 / Dec 26".
describe("a hero chart's 1D", () => {
  it("is the day's own points when the series has them", () => {
    const hours = [
      { t: "2026-12-26T09:00:00Z", v: 118 },
      { t: "2026-12-26T10:00:00Z", v: 119 },
      { t: "2026-12-26T11:00:00Z", v: 120 },
    ]
    expect(buildHeroFeedFromConvexSeries(days, "usdCompact", hours)?.rangeData["1D"]).toHaveLength(3)
  })

  it("is empty without them, never two daily points", () => {
    const feed = buildHeroFeedFromConvexSeries(days, "usdCompact")!
    expect(feed.rangeData["1D"]).toEqual([])
    expect(feed.rangeData["1W"]).toHaveLength(3)
  })
})
