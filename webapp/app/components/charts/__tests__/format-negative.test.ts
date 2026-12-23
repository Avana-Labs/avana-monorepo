import { afterEach, describe, expect, it } from "vitest"
import { setActiveCurrency } from "@/app/lib/currency/active-rate"
import { formatChartAxis, formatChartValue } from "@/app/components/charts/format"

/**
 * #42 — negative currency values must place the sign BEFORE the symbol
 * ("-$1.50K"), never after it ("$-1.50K"). Default active currency is USD.
 */
describe("chart currency sign placement", () => {
  it("formatChartValue puts the minus before the symbol", () => {
    expect(formatChartValue("usdCompact", -1_500)).toBe("-$1.50K")
    expect(formatChartValue("usdCompact", 1_500)).toBe("$1.50K")
    expect(formatChartValue("usd", -2_500.5)).toBe("-$2,500.50")
  })

  it("formatChartAxis puts the minus before the symbol", () => {
    expect(formatChartAxis("usdCompact", -1_500)).toBe("-$1.5K")
    expect(formatChartAxis("usd", -42)).toBe("-$42")
  })

  it("never shows a minus on a figure that rounds to zero (an axis read -$0)", () => {
    expect(formatChartAxis("usdCompact", -0.2)).toBe("$0")
    expect(formatChartAxis("usd", -1e-9)).toBe("$0")
    expect(formatChartValue("usdCompact", -0.001)).toBe("$0.00")
    expect(formatChartAxis("percent", -0.01)).toBe("0.0%")
    expect(formatChartValue("percent", -0.0001)).toBe("0.00%")
  })
})

describe("chart compact unit boundaries", () => {
  it("formatChartValue moves to the next unit when the two-decimal figure reaches 1,000", () => {
    expect(formatChartValue("usdCompact", 999_940)).toBe("$999.94K")
    expect(formatChartValue("usdCompact", 999_950)).toBe("$999.95K")
    expect(formatChartValue("usdCompact", 999_999)).toBe("$1.00M")
    expect(formatChartValue("usdCompact", 1_000_000)).toBe("$1.00M")
    expect(formatChartValue("usdCompact", 999_950_000)).toBe("$999.95M")
    expect(formatChartValue("usdCompact", 999_995_000)).toBe("$1.00B")
  })

  it("formatChartAxis moves to the next unit when the one-decimal figure reaches 1,000", () => {
    expect(formatChartAxis("usdCompact", 999_940)).toBe("$999.9K")
    expect(formatChartAxis("usdCompact", 999_950)).toBe("$1.0M")
    expect(formatChartAxis("usdCompact", 999_999)).toBe("$1.0M")
    expect(formatChartAxis("usdCompact", 1_000_000)).toBe("$1.0M")
    expect(formatChartAxis("usdCompact", 999_950_000)).toBe("$1.0B")
    expect(formatChartAxis("usdCompact", -999_950)).toBe("-$1.0M")
  })
})

// S7-98: "Rp1,234,567.00" is wider than its box and Indonesia's rupiah has no cents in use.
describe("chart figures in a currency without cents", () => {
  afterEach(() => setActiveCurrency("USD"))

  it("shows no decimals, except on a unit price", () => {
    setActiveCurrency("IDR")
    expect(formatChartValue("usd", 1_234.5)).not.toMatch(/\.\d\d$/)
    expect(formatChartValue("usdCompact", 0.01)).not.toMatch(/\./)
    expect(formatChartValue("price", 1_234.5)).toMatch(/\.\d\d$/)
  })
})
