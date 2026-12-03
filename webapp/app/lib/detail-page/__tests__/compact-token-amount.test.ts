import { describe, expect, it } from "vitest"
import { formatCompactTokenAmount } from "@/app/lib/detail-page/transaction-display"

// P21: the Activity rail's For column fits its amounts at 340px: two decimals under one, else three digits at most.
describe("formatCompactTokenAmount", () => {
  it("keeps a token amount to about three digits", () => {
    expect(formatCompactTokenAmount(0.9559)).toBe("0.96")
    expect(formatCompactTokenAmount(0.5935)).toBe("0.59")
    expect(formatCompactTokenAmount(12.345)).toBe("12.3")
    expect(formatCompactTokenAmount(1_500)).toBe("1.5K")
    expect(formatCompactTokenAmount(25_438)).toBe("25.4K")
    expect(formatCompactTokenAmount(2_497.1)).toBe("2.5K")
  })

  it("reads a dust amount as under a cent, nothing as 0, and drops the sign", () => {
    expect(formatCompactTokenAmount(0.004)).toBe("<0.01")
    expect(formatCompactTokenAmount(0)).toBe("0")
    expect(formatCompactTokenAmount(-3.5)).toBe("3.5")
    expect(formatCompactTokenAmount(Number.NaN)).toBe("—")
  })
})
