import { describe, expect, it } from "vitest"
import { evenGapColWidths, evenGapWidths, type EvenGapColumn } from "../even-column-gaps"
import { evenGapRole } from "../table-row-hover"

const gapsAfter = (columns: readonly EvenGapColumn[], widths: readonly number[]) =>
  columns.filter((column) => column.role !== "fixed").map((column) => widths[columns.indexOf(column)] - column.width)

describe("evenGapWidths (F17: even spacing between table columns)", () => {
  // Borrow's borrowable table at 1440: #, Asset, Wallet balance ("25.00K USDC"), APY ("4.80%"), Total borrows,
  // Utilization, Available, the Borrow button and its ⋯.
  const borrowable: EvenGapColumn[] = [
    { role: "fixed", width: 44 },
    { role: "identity", width: 240 },
    { role: "figure", width: 118 },
    { role: "figure", width: 74 },
    { role: "figure", width: 128 },
    { role: "figure", width: 96 },
    { role: "figure", width: 122 },
    { role: "fixed", width: 176 },
  ]

  it("gives every column the same gap after its widest content, wide or narrow", () => {
    const widths = evenGapWidths(borrowable, 1120, 180)!
    const gaps = gapsAfter(borrowable, widths)
    expect(new Set(gaps.map((gap) => gap.toFixed(3))).size).toBe(1)
    expect(gaps[0]).toBeGreaterThan(0)
    expect(widths.reduce((sum, width) => sum + width, 0)).toBeCloseTo(1120)
  })

  it("keeps the # and button columns at their widths", () => {
    const widths = evenGapWidths(borrowable, 1120, 180)!
    expect(widths[0]).toBe(44)
    expect(widths[7]).toBe(176)
  })

  it("never cuts a figure when the row is short: the pair name gives up room first", () => {
    const widths = evenGapWidths(borrowable, 950, 180)!
    borrowable.forEach((column, index) => {
      if (column.role === "figure") expect(widths[index]).toBe(column.width)
    })
    expect(widths[1]).toBe(950 - 44 - 118 - 74 - 128 - 96 - 122 - 176)
  })

  it("leaves the layout alone when even the pair name's floor no longer fits", () => {
    expect(evenGapWidths(borrowable, 800, 180)).toBeNull()
  })

  it("maps column kinds to roles: # and buttons fixed, the pair the identity, the rest figures", () => {
    expect(evenGapRole("index")).toBe("fixed")
    expect(evenGapRole("actionMore")).toBe("fixed")
    expect(evenGapRole("arrow")).toBe("fixed")
    expect(evenGapRole("identityMarket")).toBe("identity")
    expect(evenGapRole("even")).toBe("figure")
    expect(evenGapRole("feeRate")).toBe("figure")
  })
})

// The columns were measured from the rendered text, so each number, font and row that arrived moved them (24 Dec).
describe("evenGapColWidths (a table's columns, known before its rows)", () => {
  const columns: EvenGapColumn[] = [
    { role: "fixed", width: 44 },
    { role: "identity", width: 234 },
    { role: "figure", width: 116 },
    { role: "figure", width: 82 },
    { role: "fixed", width: 176 },
  ]

  it("keeps # and the buttons in px, the pair the rest, and every figure its content plus one same gap", () => {
    const [index, pair, first, second, action] = evenGapColWidths(columns, 1120)
    expect([index, pair, action]).toEqual(["44px", "auto", "176px"])
    const px = (width: string) => (Number.parseFloat(width) / 100) * 1120
    expect(px(first!) - 116).toBeCloseTo(px(second!) - 82, 1)
    // The pair's own rest leaves it the same gap.
    expect(1120 - 44 - 176 - px(first!) - px(second!) - 234).toBeCloseTo(px(first!) - 116, 1)
  })

  it("never cuts a figure on a row too narrow for the gaps", () => {
    const [, , first, second] = evenGapColWidths(columns, 600)
    expect((Number.parseFloat(first!) / 100) * 600).toBeCloseTo(116, 1)
    expect((Number.parseFloat(second!) / 100) * 600).toBeCloseTo(82, 1)
  })
})
