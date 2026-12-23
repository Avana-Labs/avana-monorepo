import { afterEach, describe, expect, it } from "vitest"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { currencyContext, formatCompactCurrency, formatTokenQuantityShort } from "@/app/lib/currency/format"
import { formatApy, formatPercent, formatTokenAmount } from "@/app/lib/format"

afterEach(() => setActiveLocale("EN"))

// Run 7, French: "5,198 k EURC" beside "71.45K EURC", "$435,3M" beside "4.74%". One rule: K/M/B, locale digits.
describe("one number format per locale", () => {
  it("French uses its decimal comma and the app's K/M/B everywhere", () => {
    setActiveLocale("FR")
    expect(formatTokenQuantityShort(5_198, "EURC")).toBe("5,20K EURC")
    expect(formatTokenAmount(71_450, "EURC", { compact: true })).toBe("71,45K EURC")
    expect(formatCompactCurrency(435_300_000, currencyContext("USD"))).toBe("$435,30M")
    expect(formatApy(4.74)).toBe("4,74%")
    expect(formatPercent(0.001)).toBe("<0,01%")
  })

  // 2 decimals for token amounts (owner, 23 Dec): "5.198K EURC" read as three.
  it("English keeps 2 decimals, rounded", () => {
    expect(formatTokenQuantityShort(5_198, "EURC")).toBe("5.20K EURC")
    expect(formatTokenQuantityShort(999_960, "USDC")).toBe("999.96K USDC")
    expect(formatTokenQuantityShort(12.34567, "WETH")).toBe("12.35 WETH")
    expect(formatTokenAmount(71_450, "EURC", { compact: true })).toBe("71.45K EURC")
    expect(formatApy(4.74)).toBe("4.74%")
    expect(formatPercent(1234.5, { dp: 1 })).toBe("1,234.5%")
  })
})
