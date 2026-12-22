import { describe, expect, it } from "vitest"
import { compactUnit, type CompactUnit } from "@/app/lib/compact-unit"

const suffix = (abs: number, digits: number | ((unit: CompactUnit) => number)) => compactUnit(abs, digits)?.suffix ?? null

describe("compactUnit", () => {
  it("picks the unit after rounding, so a mantissa that rounds to 1,000 moves up (one decimal)", () => {
    expect(suffix(999, 1)).toBeNull()
    expect(suffix(999_940, 1)).toBe("K")
    expect(suffix(999_950, 1)).toBe("M")
    expect(suffix(999_999, 1)).toBe("M")
    expect(suffix(1_000_000, 1)).toBe("M")
    expect(suffix(999_940_000, 1)).toBe("M")
    expect(suffix(999_950_000, 1)).toBe("B")
  })

  it("moves up only when the formatter's own decimals round to 1,000 (two decimals)", () => {
    expect(suffix(999_950, 2)).toBe("K")
    expect(suffix(999_999, 2)).toBe("M")
    expect(suffix(999_950_000, 2)).toBe("M")
    expect(suffix(999_995_000, 2)).toBe("B")
  })

  it("takes per-unit decimals, and T is the largest unit", () => {
    const kTwoElseOne = (unit: CompactUnit) => (unit.suffix === "K" ? 2 : 1)
    expect(suffix(999_950, kTwoElseOne)).toBe("K")
    expect(suffix(999_999, kTwoElseOne)).toBe("M")
    expect(suffix(999_950_000, kTwoElseOne)).toBe("B")
    expect(suffix(1_610_000_000_000, 1)).toBe("T")
    expect(suffix(9_999_950_000_000_000, 1)).toBe("T")
    expect(suffix(Number.NaN, 1)).toBeNull()
  })
})
