import { describe, expect, it } from "vitest"
import { resolveOpeningRange } from "../chart-data"
import { CHART_RANGE_OPTIONS, type ChartPoint, type ChartRangeData } from "../types"

const HOUR = 3_600_000
const NOW = Date.parse("2026-12-04T00:00:00Z")

/** Hourly points over the last `hours` hours (rising, so every point is distinct). */
function hourly(hours: number): ChartPoint[] {
  return Array.from({ length: hours + 1 }, (_, i) => ({ time: NOW - (hours - i) * HOUR, value: 100 + i, label: `h${i}` }))
}

/** A feed with `hours` of history: each range keeps the points inside its window. */
function feedWithHistory(hours: number): ChartRangeData {
  const all = hourly(hours)
  const within = (ms: number) => all.filter((p) => p.time >= NOW - ms)
  return { "1D": within(24 * HOUR), "1W": within(168 * HOUR), "1M": within(720 * HOUR), "3M": within(2160 * HOUR), "1Y": all, All: all }
}

describe("resolveOpeningRange", () => {
  it("opens on 1D when a 1M default holds only three days", () => {
    expect(resolveOpeningRange(feedWithHistory(72), [...CHART_RANGE_OPTIONS], "1M")).toBe("1D")
  })

  it("opens on 1W when 1D is not offered", () => {
    expect(resolveOpeningRange(feedWithHistory(72), ["1W", "1M", "3M", "1Y", "All"], "1M")).toBe("1W")
  })

  it("keeps the default when it is mostly covered", () => {
    expect(resolveOpeningRange(feedWithHistory(600), [...CHART_RANGE_OPTIONS], "1M")).toBe("1M")
  })

  it("keeps the default when no short range has data", () => {
    const empty: ChartRangeData = { "1D": [], "1W": [], "1M": hourly(2), "3M": hourly(2), "1Y": hourly(2), All: hourly(2) }
    expect(resolveOpeningRange(empty, ["1M", "3M", "1Y", "All"], "1M")).toBe("1M")
  })

  it("never moves off All, which has no window", () => {
    expect(resolveOpeningRange(feedWithHistory(5), [...CHART_RANGE_OPTIONS], "All")).toBe("All")
  })
})
