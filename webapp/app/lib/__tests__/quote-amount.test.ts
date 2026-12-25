// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { formatQuoteAmount } from "@/app/lib/format"
import { localizeFigureLabel, redenominateCompactUsd } from "@/app/lib/currency/format"
import { formatHealthFactor } from "@/app/lib/home-view-model"

afterEach(() => setActiveLocale("EN"))

describe("figures that rounding made wrong", () => {
  it("a quote under one token keeps four significant digits", () => {
    expect(formatQuoteAmount(0.0064213)).toBe("0.006421")
    expect(formatQuoteAmount(0.5)).toBe("0.50")
    expect(formatQuoteAmount(0.99999)).toBe("1.00")
    expect(formatQuoteAmount(1464.257)).toBe("1,464.26")
  })

  it("a price past the cents keeps its precision, in German too", () => {
    setActiveLocale("DE")
    expect(localizeFigureLabel("$7.911")).toBe("$7,911")
    // Not a price: three digits after a dot are a German thousand already.
    expect(localizeFigureLabel("1.689")).toBe("1.689")
    setActiveLocale("EN")
    expect(redenominateCompactUsd("$7.911", { currency: "USD", symbol: "$", rate: 1 } as never)).toBe("$7.911")
  })

  it("a health factor never rounds up onto the line it is under", () => {
    expect(formatHealthFactor(1.0957)).toBe("1.09")
    expect(formatHealthFactor(0.997)).toBe("0.99")
    expect(formatHealthFactor(1.1)).toBe("1.10")
    expect(formatHealthFactor(1.236)).toBe("1.24")
  })
})
