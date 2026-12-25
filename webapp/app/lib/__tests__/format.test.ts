import { describe, expect, it } from "vitest"
import {
  formatApy,
  formatCompactUsd,
  formatDate,
  formatPercent,
  formatTokenAmount,
  formatUsd,
  formatUsdExact,
} from "@/app/lib/format"

describe("formatPercent", () => {
  it("defaults to two decimals", () => {
    expect(formatPercent(5.3)).toBe("5.30%")
    expect(formatPercent(30.1)).toBe("30.10%")
    expect(formatPercent(0.49)).toBe("0.49%")
  })

  it("honors a custom decimal count", () => {
    expect(formatPercent(37.104, { dp: 1 })).toBe("37.1%")
    expect(formatPercent(62.1, { dp: 0 })).toBe("62%")
  })

  it("prefixes a plus sign for positive values when asked", () => {
    expect(formatPercent(2.5, { sign: true })).toBe("+2.50%")
    expect(formatPercent(-2.5, { sign: true })).toBe("-2.50%")
    expect(formatPercent(0, { sign: true })).toBe("0.00%")
  })

  it("drops the minus sign from values that round to zero", () => {
    expect(formatPercent(-0)).toBe("0.00%")
    expect(formatPercent(-0.001)).toBe("0.00%")
    expect(formatPercent(-0.004, { sign: true })).toBe("0.00%")
    expect(formatPercent(0.004, { sign: true })).toBe("0.00%")
    expect(formatPercent(-0.04, { dp: 1 })).toBe("0.0%")
    expect(formatPercent(-0.006)).toBe("-0.01%")
  })

  it("renders an em dash for non-finite input", () => {
    expect(formatPercent(Number.NaN)).toBe("—")
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("—")
  })
})

describe("formatApy", () => {
  it("uses the 2dp asset convention", () => {
    expect(formatApy(5.3)).toBe("5.30%")
  })
})

describe("formatTokenAmount", () => {
  // 2 decimals for every token amount: whole amounts too, so a column of figures lines up.
  it("keeps 2 decimals at or above 100 units", () => {
    expect(formatTokenAmount(18_464.530261, "GHO")).toBe("18,464.53 GHO")
    expect(formatTokenAmount(18_965.08026)).toBe("18,965.08")
    expect(formatTokenAmount(12_500)).toBe("12,500.00")
    expect(formatTokenAmount(250.129)).toBe("250.13")
  })

  it("keeps 2 decimals between 1 and 100 units, rounded", () => {
    expect(formatTokenAmount(12.3456789, "WETH")).toBe("12.35 WETH")
    expect(formatTokenAmount(1.5)).toBe("1.50")
  })

  it("keeps 2 decimals down to 0.005, then 4 significant digits capped at 6 decimals", () => {
    expect(formatTokenAmount(0.49321234, "cbBTC")).toBe("0.49 cbBTC")
    expect(formatTokenAmount(0.0049321234)).toBe("0.004932")
    expect(formatTokenAmount(0.0000123456)).toBe("0.000012")
    expect(formatTokenAmount(0.0000001)).toBe("<0.000001")
  })

  it("shortens to K/M/B when compact", () => {
    expect(formatTokenAmount(18_464.53, "GHO", { compact: true })).toBe("18.46K GHO")
    expect(formatTokenAmount(29_460_000, undefined, { compact: true })).toBe("29.46M")
    expect(formatTokenAmount(1_200_000_000, undefined, { compact: true })).toBe("1.20B")
    expect(formatTokenAmount(950.123, undefined, { compact: true })).toBe("950.12")
  })

  it("moves to the next unit when the compact two-decimal figure reaches 1,000", () => {
    const compact = (value: number) => formatTokenAmount(value, undefined, { compact: true })
    expect(compact(999_940)).toBe("999.94K")
    expect(compact(999_950)).toBe("999.95K")
    expect(compact(999_999)).toBe("1.00M")
    expect(compact(1_000_000)).toBe("1.00M")
    expect(compact(999_950_000)).toBe("999.95M")
    expect(compact(999_995_000)).toBe("1.00B")
  })

  it("renders zero, non-finite and negative amounts", () => {
    expect(formatTokenAmount(0, "GHO")).toBe("0.00 GHO")
    expect(formatTokenAmount(Number.NaN)).toBe("0.00")
    expect(formatTokenAmount(-1_234.567)).toBe("-1,234.57")
  })
})

describe("formatDate", () => {
  it("reads a dash for a time that is no date instead of throwing", () => {
    const time = { hour: "numeric", minute: "2-digit" } as const
    expect(formatDate(Number.NaN, time)).toBe("—")
    expect(formatDate(new Date(Number.NaN), time)).toBe("—")
    expect(formatDate(new Date(undefined as unknown as number), time)).toBe("—")
    expect(formatDate(Date.UTC(2026, 11, 22), { month: "short", year: "numeric", timeZone: "UTC" })).toBe("Dec 2026")
  })
})

describe("consolidated USD/APY formatters", () => {
  it("formatUsd matches formatUsdExact; formatCompactUsd is compact", () => {
    expect(formatUsd(1234)).toBe(formatUsdExact(1234))
    expect(formatCompactUsd(5000)).toBe("$5.00K")
  })

  it("formatCompactUsd moves to the next unit when the rounded figure reaches 1,000 ($1.00M, never $1000.00K)", () => {
    expect(formatCompactUsd(999_994)).toBe("$999.99K")
    expect(formatCompactUsd(999_995)).toBe("$1.00M")
    expect(formatCompactUsd(999_999)).toBe("$1.00M")
    expect(formatCompactUsd(1_000_000)).toBe("$1.00M")
    expect(formatCompactUsd(999_995_000)).toBe("$1.00B")
    expect(formatCompactUsd(-999_995)).toBe("-$1.00M")
  })

  it("canonical USD formatters never emit $NaN for non-finite input", () => {
    expect(formatUsdExact(Number.NaN)).toBe("—")
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe("—")
    expect(formatCompactUsd(Number.NaN)).toBe("—")
  })
})
