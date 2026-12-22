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

  // Josue (22 Dec): Pledged and Staked follow the hover like Supplied and Borrowed, never a dash.
  it("reads Pledged and Staked at the hovered time", () => {
    const withExtras = { ...series, pledged: [p(0, 1_000), p(10, 2_500)], staked: [p(0, 0), p(10, 5_000)] }
    const at = summaryAtTime(withExtras, 5, { ...live, pledgedUsd: 2_500, stakedUsd: 5_000 })
    expect(at.pledgedUsd).toBe(1_000)
    expect(at.stakedUsd).toBe(0)
    expect(summaryAtTime(withExtras, 12, live).stakedUsd).toBe(5_000)
  })

  it("holds the first kept value before it, and today's sum with nothing kept", () => {
    // A chain wallet's older points have no pledge or stake: before the first kept one, that one's value holds.
    const late = { ...series, pledged: [p(8, 700)] }
    const at = summaryAtTime(late, 2, { ...live, pledgedUsd: 900, stakedUsd: 40 })
    expect(at.pledgedUsd).toBe(700)
    expect(at.stakedUsd).toBe(40)
    expect(summaryAtTime(series, 2, live)).toMatchObject({ pledgedUsd: 0, stakedUsd: 0 })
  })
})
