import { describe, expect, it } from "vitest"
import { cutDecimals, sanitizeDecimalInput } from "@/app/lib/action-system/amount-input"

const typedAmount = (value: string, maxDecimals: number) => cutDecimals(sanitizeDecimalInput(value), maxDecimals)
import { formatActionAmount } from "@/app/lib/action-system/formatters"

describe("typed amounts and amount labels", () => {
  it("cuts a typed amount to the token's decimals and drops letters", () => {
    expect(typedAmount("abc0.12345678901234567890", 18)).toBe("")
    expect(typedAmount("0.12345678901234567890", 18)).toBe("0.123456789012345678")
    expect(typedAmount("1.2345678", 6)).toBe("1.234567")
    expect(typedAmount("12.", 6)).toBe("12.")
  })

  it("labels dust as below the smallest shown digit, not 0", () => {
    expect(formatActionAmount(0.0000001, "GHO", 4)).toBe("<0.0001 GHO")
    expect(formatActionAmount(0, "GHO")).toBe("0.00 GHO")
    expect(formatActionAmount(1.5, "GHO")).toBe("1.50 GHO")
  })
})
