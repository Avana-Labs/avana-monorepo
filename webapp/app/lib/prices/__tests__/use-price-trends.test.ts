import { describe, expect, it } from "vitest"
import { FIXED_PRICES_USD } from "@sandbox/app/lib/prices/price-aliases"
import { priceTrendOf } from "@/app/lib/prices/use-price-trends"

describe("priceTrendOf", () => {
  it("ends the day's line on the live price and gives the change of the market's own series", () => {
    const trend = priceTrendOf({ eth: [2_000, 2_050] }, "ETH", 2_100)!
    expect(trend.points).toEqual([2_000, 2_050, 2_100])
    expect(trend.changePct).toBeCloseTo(2.5)
  })

  it("draws nothing without two real prices, rather than a made-up line", () => {
    expect(priceTrendOf(undefined, "ETH", 2_100)).toBeNull()
    expect(priceTrendOf({ eth: [2_000] }, "ETH", 2_100)).toBeNull()
  })

  it("leaves the live price off when it is missing, and for a token Avana holds at a fixed price", () => {
    expect(priceTrendOf({ eth: [2_000, 2_050] }, "ETH", undefined)!.points).toEqual([2_000, 2_050])
    const fixed = [...FIXED_PRICES_USD.keys()][0]!
    expect(priceTrendOf({ [fixed]: [0.999, 0.998] }, fixed, 1)!.points).toEqual([0.999, 0.998])
  })
})
