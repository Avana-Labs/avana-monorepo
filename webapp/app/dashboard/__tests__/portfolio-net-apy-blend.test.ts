import { describe, expect, it } from "vitest"
import { estimateBorrowNetApyPctFromRows } from "@/app/dashboard/dashboard-tab-metrics"

describe("estimateBorrowNetApyPctFromRows edge cases", () => {
  it("returns 0 when equity is zero or negative", () => {
    expect(estimateBorrowNetApyPctFromRows(1_000, 1_000, [], [])).toBe(0)
    expect(estimateBorrowNetApyPctFromRows(500, 800, [], [])).toBe(0)
  })
})
