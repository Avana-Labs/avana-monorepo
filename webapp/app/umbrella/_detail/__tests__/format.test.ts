import { afterEach, describe, expect, it } from "vitest"
import { setActiveCurrency } from "@/app/lib/currency/active-rate"
import { formatUsd } from "../format"

afterEach(() => setActiveCurrency("USD"))

describe("formatUsd", () => {
  it("keeps two decimals below 1,000 and whole units above", () => {
    expect(formatUsd(8.4)).toBe("$8.40")
    expect(formatUsd(7.88)).toBe("$7.88")
    expect(formatUsd(910.34)).toBe("$910.34")
    expect(formatUsd(1_234.5)).toBe("$1,235")
    expect(formatUsd(299_447.98765)).toBe("$299,448")
    expect(formatUsd(0)).toBe("$0.00")
  })

  it("drops decimals for a zero-decimal currency and shows a dash without a value", () => {
    setActiveCurrency("JPY")
    expect(formatUsd(10)).not.toMatch(/\./)
    expect(formatUsd(null)).toBe("—")
  })
})
