import { describe, expect, it } from "vitest"
import * as amountInput from "@/app/lib/action-system/amount-input"
import {
  parseActionPercentBps,
  parsePositiveActionAmount,
  sanitizeDecimalInput,
} from "@/app/lib/action-system/amount-input"
import { parseFixed } from "@/app/lib/borrow-system/model"

describe("action amount parsing", () => {
  it.each(["1abc", "1.2.3", "1,000", "Infinity", "NaN", "-1", "0", ""])("rejects malformed amount %s", (value) => {
    expect(parsePositiveActionAmount(value)).toBeNull()
  })

  it("accepts complete positive decimal input", () => {
    expect(parsePositiveActionAmount("12.34")).toBe(12.34)
    expect(parsePositiveActionAmount(".5")).toBe(0.5)
    expect(parsePositiveActionAmount("1.")).toBe(1)
  })

  it("validates decimal input non-destructively while typing", () => {
    expect(sanitizeDecimalInput("qqqqqq")).toBe("")
    // Comma is the decimal separator in de/fr/es/…: "1,5" is 1.5, never 15.
    expect(sanitizeDecimalInput("1,5")).toBe("1.5")
    // An invalid character stops parsing instead of concatenating the digits around it.
    expect(sanitizeDecimalInput("12a3.4b5")).toBe("12")
    expect(sanitizeDecimalInput("1e9")).toBe("1")
    expect(sanitizeDecimalInput("-5")).toBe("")
    // A stray second separator is dropped rather than merging the fraction groups.
    expect(sanitizeDecimalInput("1.2.3")).toBe("1.2")
    expect(sanitizeDecimalInput("12.34.56")).toBe("12.34")
    // Stays incremental-typing friendly: a trailing/leading separator is preserved.
    expect(sanitizeDecimalInput("1.")).toBe("1.")
    expect(sanitizeDecimalInput(".5")).toBe(".5")
    expect(sanitizeDecimalInput("12.34")).toBe("12.34")
  })

  it("converts percentages to integer basis points within 0-100%", () => {
    expect(parseActionPercentBps("25")).toBe(2500)
    expect(parseActionPercentBps("12.345")).toBe(1235)
    expect(parseActionPercentBps("100.1")).toBeNull()
    expect(parseActionPercentBps("50abc")).toBeNull()
  })

  it("rejects amounts at or beyond the exponential-notation threshold (>=1e21)", () => {
    // Regression: 1e30 was accepted, then Number#toFixed(6) returned "1e+30"
    // which parseFixed rejected by throwing, crashing the borrow preview.
    expect(parsePositiveActionAmount("1000000000000000000000000000000")).toBeNull()
    expect(parsePositiveActionAmount("1e30")).toBeNull()
    expect(parsePositiveActionAmount(String(1e21))).toBeNull()
  })

  it("keeps accepted amounts safe to feed parseFixed via toFixed(6)", () => {
    const value = parsePositiveActionAmount("12345.6789")
    expect(value).not.toBeNull()
    const fixed = value!.toFixed(6)
    expect(fixed).not.toMatch(/e/i)
    expect(() => parseFixed(fixed, 6)).not.toThrow()
  })
})

describe("maxFillAmount", () => {
  it("rounds a Max fill down to 6 decimals and drops trailing zeros", () => {
    const { maxFillAmount } = amountInput
    expect(maxFillAmount(19980.01998001998)).toBe("19980.01998")
    expect(maxFillAmount(1.23456789)).toBe("1.234567")
    expect(maxFillAmount("19980.019980019980019980")).toBe("19980.01998")
    expect(maxFillAmount(20000)).toBe("20000")
    expect(maxFillAmount(0.1 + 0.2)).toBe("0.3")
    expect(maxFillAmount(-1)).toBe("0")
    expect(maxFillAmount("19980.019980019980019980", amountInput.tokenInputDecimals(1, 18))).toBe("19980.01")
    expect(maxFillAmount(299_447.987654, amountInput.tokenInputDecimals(0.9998, 6))).toBe("299447.98")
    expect(amountInput.tokenInputDecimals(3_000)).toBe(6)
    expect(amountInput.tokenInputDecimals(90_000, 8)).toBe(7)
    expect(amountInput.tokenInputDecimals(undefined)).toBe(6)
  })
})

describe("grouped amount field", () => {
  it("groups the whole part and reads a typed comma as the decimal key", () => {
    const { groupDecimalInput, readGroupedDecimalInput } = amountInput
    expect(groupDecimalInput("22232.5")).toBe("22,232.5")
    expect(groupDecimalInput("1234567.")).toBe("1,234,567.")
    expect(readGroupedDecimalInput("22,2325", "22,232")).toBe("222325")
    expect(readGroupedDecimalInput("1,", "1")).toBe("1.")
    expect(readGroupedDecimalInput("1,234,", "1,234")).toBe("1234.")
  })
})
