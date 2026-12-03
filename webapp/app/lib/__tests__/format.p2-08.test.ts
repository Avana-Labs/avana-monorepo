import { describe, expect, it } from "vitest"
import { formatCompactUsd, formatUsd, formatUsdExact } from "@/app/lib/format"

describe("consolidated USD/APR formatters", () => {
  it("P2-08: re-exports borrow-sim USD helpers and keeps APR on format.ts", () => {
    expect(formatUsd(1234)).toBe(formatUsdExact(1234))
    expect(formatCompactUsd(5000)).toBe("$5.0K")
  })

  it("formatCompactUsd moves to the next unit when the rounded figure reaches 1,000 ($1.0M, never $1000.0K)", () => {
    expect(formatCompactUsd(999_940)).toBe("$999.9K")
    expect(formatCompactUsd(999_950)).toBe("$1.0M")
    expect(formatCompactUsd(999_999)).toBe("$1.0M")
    expect(formatCompactUsd(1_000_000)).toBe("$1.0M")
    expect(formatCompactUsd(999_950_000)).toBe("$1.0B")
    expect(formatCompactUsd(-999_950)).toBe("-$1.0M")
  })

  it("canonical USD formatters never emit $NaN for non-finite input (#40)", () => {
    expect(formatUsdExact(Number.NaN)).toBe("—")
    expect(formatUsd(Number.POSITIVE_INFINITY)).toBe("—")
    expect(formatCompactUsd(Number.NaN)).toBe("—")
  })
})
