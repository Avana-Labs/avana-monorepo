import { describe, expect, it } from "vitest"
import { formatCompactUsd, formatUsd, formatUsdExact } from "@/app/lib/format"

describe("consolidated USD/APY formatters", () => {
  it("P2-08: re-exports borrow-sim USD helpers and keeps APY on format.ts", () => {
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

  it("canonical USD formatters never emit $NaN for non-finite input (#40)", () => {
    expect(formatUsdExact(Number.NaN)).toBe("—")
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe("—")
    expect(formatCompactUsd(Number.NaN)).toBe("—")
  })
})
