import { describe, expect, it } from "vitest"
import { sumConvexSeries, utilizationSeries } from "@/app/lib/chart-feeds"

describe("sumConvexSeries", () => {
  it("sums the bands point-wise, each carrying its last value and nothing before its first point", () => {
    const full = [
      { t: "2026-12-01", v: 100 },
      { t: "2026-12-03", v: 120 },
    ]
    const custom = [
      { t: "2026-12-02", v: 10 },
      { t: "2026-12-03", v: 30 },
    ]
    expect(sumConvexSeries([full, custom])).toEqual([
      { t: "2026-12-01", v: 100 },
      { t: "2026-12-02", v: 110 },
      { t: "2026-12-03", v: 150 },
    ])
  })

  it("reads utilization as summed borrowed over summed supplied, capped at 100", () => {
    const supplied = [
      { t: "a", v: 200 },
      { t: "b", v: 0 },
    ]
    const borrowed = [
      { t: "a", v: 50 },
      { t: "b", v: 10 },
    ]
    expect(utilizationSeries(supplied, borrowed)).toEqual([
      { t: "a", v: 25 },
      { t: "b", v: 0 },
    ])
  })
})
