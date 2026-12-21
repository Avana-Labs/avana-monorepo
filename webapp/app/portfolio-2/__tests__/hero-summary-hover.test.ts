import { describe, expect, it } from "vitest"
import { summaryAtTime } from "../portfolio-hero"

const p = (time: number, value: number) => ({ time, value, label: String(time) })
const series = {
  netValue: [p(0, 100), p(10, 150)],
  supplied: [p(0, 200), p(10, 300)],
  borrowed: [p(0, 100), p(10, 150)],
  healthFactor: [],
}
const live = { suppliedUsd: 300, borrowedUsd: 150, availableToBorrowUsd: 60 }

describe("summaryAtTime", () => {
  it("returns the live figures with no hovered time", () => {
    expect(summaryAtTime(series, null, live)).toBe(live)
  })

  it("reads the hovered points and derives available from today's capacity share", () => {
    // share = (150 + 60) / 300 = 0.7; 200 * 0.7 - 100 = 40
    const at = summaryAtTime(series, 5, live)
    expect(at.suppliedUsd).toBe(200)
    expect(at.borrowedUsd).toBe(100)
    expect(at.availableToBorrowUsd).toBeCloseTo(40)
  })

  it("never shows a negative available", () => {
    expect(summaryAtTime(series, 5, { suppliedUsd: 300, borrowedUsd: 150, availableToBorrowUsd: 0 }).availableToBorrowUsd).toBe(0)
  })
})
