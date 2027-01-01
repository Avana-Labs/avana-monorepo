import { describe, expect, it } from "vitest"
import {
  currencyContext,
  convertFromUsd,
  formatActivityTokenAmount,
  formatCompactCurrency,
  formatExactCurrency,
  formatFixedCurrency,
  formatPriceCurrency,
  formatTokenQuantity,
  formatTokenQuantityShort,
  redenominateCompactUsd,
} from "@/app/lib/currency/format"

describe("formatActivityTokenAmount", () => {
  it("de-fuzzes reconstructed round-number amounts to a clean value (no false precision)", () => {
    // A 100 USDC supply reconstructs from USD to 100.0135; a 50 USDC withdraw to 50.01; a 1 GHO
    // withdraw to 1.0004 — all must read clean, not with a trailing cent of drift.
    expect(formatActivityTokenAmount(100.0135, "USDC")).toBe("100.00 USDC")
    expect(formatActivityTokenAmount(50.01, "USDC")).toBe("50.00 USDC")
    expect(formatActivityTokenAmount(1.0004, "GHO")).toBe("1.00 GHO")
    expect(formatActivityTokenAmount(37_503.9557, "USDG")).toBe("37,504.00 USDG")
  })

  it("keeps genuinely fractional balances legible (3 significant figures under 1,000)", () => {
    expect(formatActivityTokenAmount(0.493175, "cbBTC")).toBe("0.49 cbBTC")
    expect(formatActivityTokenAmount(15.5215, "ETH")).toBe("15.50 ETH")
    // A large deposit keeps its full integer part rather than collapsing to 3 figures.
    expect(formatActivityTokenAmount(229_254.31, "ARB")).toBe("229,254.00 ARB")
  })

  it("handles non-finite input", () => {
    expect(formatActivityTokenAmount(Number.NaN, "ETH")).toBe("0.00 ETH")
  })
})

describe("currency formatting", () => {
  it("converts USD to the selected currency using its rate + symbol", () => {
    const ctx = currencyContext("CNY")
    expect(ctx.symbol).toBe("CN¥")
    expect(convertFromUsd(100, ctx)).toBeCloseTo(718, 0)
    // $1.6M * 7.18 ≈ CN¥11.5M
    expect(formatCompactCurrency(1_600_000, ctx)).toBe("CN¥11.49M")
  })

  it("honors an explicit rate override (e.g. live FX)", () => {
    const ctx = currencyContext("EUR", 0.9)
    expect(convertFromUsd(1000, ctx)).toBe(900)
  })

  it("uses zero decimals for zero-decimal currencies in exact formatting", () => {
    expect(formatExactCurrency(10, currencyContext("JPY"))).toBe("¥1,510")
    expect(formatExactCurrency(10, currencyContext("USD"))).toBe("$10.00")
  })

  it("keeps a unit price's decimals in a currency whose amounts have none", () => {
    const yen = currencyContext("JPY", 150)
    // GHO at $0.0028 is ¥0.42, never "¥0"; USDC a hair off its peg is not a flat "¥150".
    expect(formatPriceCurrency(0.0028, yen)).toBe("¥0.42")
    expect(formatPriceCurrency(0.9996, yen)).toBe("¥149.94")
    expect(formatPriceCurrency(0.05, yen)).toBe("¥7.50")
    expect(formatExactCurrency(0.9996, yen)).toBe("¥150")
  })

  it("writes a large unit price whole in a currency with no minor unit", () => {
    expect(formatPriceCurrency(53_072.3, currencyContext("JPY", 100))).toBe("¥5,307,230")
    expect(formatPriceCurrency(1_600, currencyContext("KRW", 1_400))).toBe("₩2,240,000")
    expect(formatPriceCurrency(53_072.31, currencyContext("USD"))).toBe("$53,072.31")
  })

  it("writes a stablecoin just under $1 with the decimals of one just over it", () => {
    const usd = currencyContext("USD")
    expect(formatPriceCurrency(0.999342, usd)).toBe("$0.9993")
    expect(formatPriceCurrency(1.000234, usd)).toBe("$1.0002")
    expect(formatPriceCurrency(0.000123, usd)).toBe("$0.000123")
  })

  it("handles negative values with a leading sign", () => {
    expect(formatCompactCurrency(-2_000_000, currencyContext("USD"))).toBe("-$2.00M")
  })

  it("moves to the next unit when the rounded figure reaches 1,000 ($1.00M, never $1000.00K)", () => {
    const usd = currencyContext("USD")
    expect(formatCompactCurrency(999_940, usd)).toBe("$999.94K")
    expect(formatCompactCurrency(999_995, usd)).toBe("$1.00M")
    expect(formatCompactCurrency(999_999, usd)).toBe("$1.00M")
    expect(formatCompactCurrency(1_000_000, usd)).toBe("$1.00M")
    expect(formatCompactCurrency(999_995_000, usd)).toBe("$1.00B")
    expect(formatCompactCurrency(-999_995, usd)).toBe("-$1.00M")
  })
})

describe("formatTokenQuantity", () => {
  it("moves to the next unit when the two-decimal figure reaches 1,000", () => {
    expect(formatTokenQuantity(999_940, "USDC")).toBe("999.94K USDC")
    expect(formatTokenQuantity(999_950, "USDC")).toBe("999.95K USDC")
    expect(formatTokenQuantity(999_999, "USDC")).toBe("1.00M USDC")
    expect(formatTokenQuantity(1_000_000, "USDC")).toBe("1.00M USDC")
    expect(formatTokenQuantity(999_950_000, "USDC")).toBe("999.95M USDC")
    expect(formatTokenQuantity(999_995_000, "USDC")).toBe("1.00B USDC")
  })
})

describe("redenominateCompactUsd", () => {
  it("returns the string unchanged when the active currency is USD", () => {
    expect(redenominateCompactUsd("$312.4M", currencyContext("USD"))).toBe("$312.4M")
  })

  it("re-denominates a compact USD magnitude into the active currency", () => {
    // $312.4M * 0.92 ≈ €287.4M
    expect(redenominateCompactUsd("$312.4M", currencyContext("EUR"))).toBe("€287.41M")
  })

  it("handles B / K suffixes and thousands separators", () => {
    expect(redenominateCompactUsd("$1.6B", currencyContext("CNY"))).toBe("CN¥11.49B")
    expect(redenominateCompactUsd("$4,050", currencyContext("EUR"))).toBe("€3,726.00")
  })

  it("preserves decimals for sub-thousand token prices", () => {
    // A token price ($883.74) keeps cents so it matches the live tooltip.
    expect(redenominateCompactUsd("$100.00", currencyContext("EUR"))).toBe("€92.00")
  })

  it("preserves positive dust without mixing currency symbols", () => {
    expect(redenominateCompactUsd("<$0.01", currencyContext("EUR"))).toBe("<€0.01")
    expect(redenominateCompactUsd("<$0.01", currencyContext("JPY"))).toBe("<¥1")
  })

  it("re-signs negative magnitudes", () => {
    expect(redenominateCompactUsd("-$2.0M", currencyContext("EUR"))).toBe("-€1.84M")
  })

  it("leaves non-money strings (percentages, plain text) untouched", () => {
    expect(redenominateCompactUsd("62.1%", currencyContext("EUR"))).toBe("62.1%")
    expect(redenominateCompactUsd("Uniswap v3, Chainlink ETH", currencyContext("EUR"))).toBe(
      "Uniswap v3, Chainlink ETH",
    )
  })
})

describe("formatFixedCurrency", () => {
  it("converts to the currency with fixed decimals, none for zero-decimal currencies, and '—' without a value", () => {
    expect(formatFixedCurrency(12.3456, currencyContext("EUR", 0.9), 4)).toBe("€11.1110")
    expect(formatFixedCurrency(-1500, currencyContext("USD"), 0)).toBe("-$1,500")
    expect(formatFixedCurrency(10, currencyContext("JPY", 151), 2)).toBe("¥1,510")
    expect(formatFixedCurrency(Number.NaN, currencyContext("USD"), 2)).toBe("—")
  })
})

describe("amounts under a hundredth", () => {
  it("show their own digits, cut and never rounded up to 0.01", () => {
    expect(formatTokenQuantity(0.0058, "ETH")).toBe("0.0058 ETH")
    expect(formatTokenQuantityShort(0.005005, "GHO")).toBe("0.005005 GHO")
    expect(formatTokenQuantity(0.00579999, "ETH")).toBe("0.005799 ETH")
    expect(formatTokenQuantity(0.0000004, "ETH")).toBe("<0.000001 ETH")
    expect(formatActivityTokenAmount(0.0058, "ETH")).toBe("0.0058 ETH")
    expect(formatTokenQuantity(0.0151, "ETH")).toBe("0.02 ETH")
  })
})
