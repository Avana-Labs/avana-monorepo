import { afterEach, describe, expect, it } from "vitest"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import { figureForms } from "@/app/lib/ui/stat-value-size"

afterEach(() => setActiveLocale("EN"))

describe("figureForms", () => {
  it("goes compact, then compact with fewer decimals", () => {
    expect(figureForms("$1,234,567.89")).toEqual(["$1,234,567.89", "$1.23M", "$1.2M", "$1M"])
    expect(figureForms("-$1,999,999.60")).toEqual(["-$1,999,999.60", "-$2.00M", "-$2.0M", "-$2M"])
    expect(figureForms("$48,120.45 (0.87%)")).toEqual(["$48,120.45 (0.87%)", "$48.12K (0.87%)", "$48.1K (0.87%)", "$48K (0.87%)"])
    expect(figureForms("$999,999.99")).toEqual(["$999,999.99", "$1.00M", "$1.0M", "$1M"])
    expect(figureForms("Rp1,610,000,000,000")).toEqual(["Rp1,610,000,000,000", "Rp1.61T", "Rp1.6T", "Rp2T"])
    expect(figureForms("24,789.05 USDC")).toEqual(["24,789.05 USDC", "24.79K USDC", "24.8K USDC", "25K USDC"])
    expect(figureForms("▲ +$155,122.72 · 2.04%")).toEqual(["▲ +$155,122.72 · 2.04%", "▲ +$155.12K · 2.04%", "▲ +$155.1K · 2.04%", "▲ +$155K · 2.04%"])
  })

  it("leaves small, compact, masked and rate figures as they are", () => {
    for (const text of ["$0.00", "$9,999.99", "$1.2M", "••••", "—", "12345.67%", "10.0×", "None", "Dec 2026"]) {
      expect(figureForms(text)).toEqual([text])
    }
  })

  it("reads other languages' separators", () => {
    setActiveLocale("DE")
    expect(figureForms("$1.234.567,89")).toEqual(["$1.234.567,89", "$1,23M", "$1,2M", "$1M"])
    setActiveLocale("FR")
    expect(figureForms("$24 888,15")).toEqual(["$24 888,15", "$24,89K", "$24,9K", "$25K"])
  })
})
