import { describe, expect, it } from "vitest"
import { quoteDeviation } from "../quote-deviation"

const at = (outputAmount: number, impactPct = 0) =>
  quoteDeviation({ inputAmount: 100, outputAmount, inputPriceUsd: 1, outputPriceUsd: 1, impactPct })

describe("a quote far from the market price", () => {
  it("names a quote over the market, which no impact figure shows", () => {
    expect(at(105.6)).toEqual({ direction: "above", pct: expect.closeTo(5.6, 5) })
  })

  it("names a quote under the market while the button is not amber", () => {
    expect(at(95, 0.4)).toEqual({ direction: "below", pct: expect.closeTo(5, 5) })
  })

  it("says nothing within 3%, unpriced, or when the amber button already names the loss", () => {
    expect(at(98)).toBeNull()
    expect(at(102.9)).toBeNull()
    expect(at(90, 10)).toBeNull()
    expect(quoteDeviation({ inputAmount: 100, outputAmount: 120, inputPriceUsd: Number.NaN, outputPriceUsd: 1, impactPct: 0 })).toBeNull()
    expect(quoteDeviation({ inputAmount: null, outputAmount: 120, inputPriceUsd: 1, outputPriceUsd: 1, impactPct: 0 })).toBeNull()
  })
})
