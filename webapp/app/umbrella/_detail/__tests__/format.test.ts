import { afterEach, describe, expect, it } from "vitest"
import { setActiveCurrency } from "@/app/lib/currency/active-rate"
import { formatUsd } from "../format"

afterEach(() => setActiveCurrency("USD"))

describe("formatUsd", () => {
  it("keeps two decimals so neighbouring amounts align", () => {
    expect(formatUsd(8.4)).toBe("$8.40")
    expect(formatUsd(7.88)).toBe("$7.88")
    expect(formatUsd(1_234.5)).toBe("$1,234.50")
    expect(formatUsd(0)).toBe("$0.00")
  })

  it("drops decimals for a zero-decimal currency and shows a dash without a value", () => {
    setActiveCurrency("JPY")
    expect(formatUsd(10)).not.toMatch(/\./)
    expect(formatUsd(null)).toBe("—")
  })
})
