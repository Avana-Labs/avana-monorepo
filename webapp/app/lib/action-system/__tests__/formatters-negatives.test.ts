import { describe, expect, it } from "vitest"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatCompactUsd, formatUsdExact } from "@/app/lib/borrow-market-rows"

// Currency layer is untouched here, so the active currency stays USD ("$"),
// which is what these assertions assume.
describe("USD formatter negative handling (#130)", () => {
  it("places the minus sign OUTSIDE the currency symbol, not inside", () => {
    expect(formatActionUsd(-500)).toBe("-$500.00")
    expect(formatUsdExact(-500)).toBe("-$500.00")
    expect(formatCompactUsd(-500)).toBe("-$500.00")
  })

  it("never renders a negative sign for a value that rounds to zero (no $-0.00)", () => {
    expect(formatActionUsd(-0.001)).toBe("$0.00")
    expect(formatUsdExact(-0.004)).toBe("$0.00")
    expect(formatCompactUsd(-0.004)).toBe("$0.00")
    expect(formatCompactUsd(0)).toBe("$0.00")
  })
})
