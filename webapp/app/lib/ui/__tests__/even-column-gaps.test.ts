// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { evenGapWidths, type EvenGapColumn } from "../even-column-gaps"
import { evenGapRole } from "@/app/components/market-table-primitives"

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

describe("useEvenColumnGaps on a table with no width", () => {
  it("leaves its columns' own widths alone", async () => {
    const { render } = await import("@testing-library/react")
    const React = await import("react")
    const { useEvenColumnGaps } = await import("../even-column-gaps")
    function Table() {
      const ref = React.useRef<HTMLTableElement | null>(null)
      useEvenColumnGaps(ref, () => "figure")
      return React.createElement(
        "table",
        { ref },
        React.createElement("colgroup", null, React.createElement("col", { style: { width: "40%" } }), React.createElement("col", { style: { width: "60%" } })),
        React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, "A"), React.createElement("th", null, "B"))),
      )
    }
    const previous = window.innerWidth
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 })
    const { container } = render(React.createElement(Table))
    Object.defineProperty(window, "innerWidth", { configurable: true, value: previous })
    expect([...container.querySelectorAll("col")].map((col) => (col as HTMLElement).style.width)).toEqual(["40%", "60%"])
  })
})

// 23 Dec QA: Earn's four group tables started APY at 681, 714, 674 and 689px at 1920: each table shared out its own
// row's room by its own content. Tables of one group now lay out from the group's widest content per column.
describe("useEvenColumnGaps with a group", () => {
  async function renderTables(group: string | undefined) {
    const { render } = await import("@testing-library/react")
    const React = await import("react")
    const { useEvenColumnGaps, EVEN_GAP_GROUP_ATTR } = await import("../even-column-gaps")
    function Table({ widths }: { widths: [number, number] }) {
      const ref = React.useRef<HTMLTableElement | null>(null)
      useEvenColumnGaps(ref, (index) => (index === 0 ? "identity" : "figure"), [], group)
      return React.createElement(
        "table",
        { ref, ...(group ? { [EVEN_GAP_GROUP_ATTR]: group } : {}) },
        React.createElement("colgroup", null, React.createElement("col"), React.createElement("col")),
        React.createElement(
          "thead",
          null,
          React.createElement("tr", null, ...widths.map((w, i) => React.createElement("th", { key: i, "data-w": w }, "x"))),
        ),
      )
    }
    const rect = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const width = this.tagName === "TABLE" ? 1000 : Number(this.dataset.w ?? 0)
      return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    }
    const previous = window.innerWidth
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 })
    try {
      const { container } = render(
        React.createElement(
          "div",
          null,
          React.createElement(Table, { widths: [300, 100] }),
          React.createElement(Table, { widths: [200, 150] }),
        ),
      )
      return [...container.querySelectorAll("table")].map((table) =>
        [...table.querySelectorAll("col")].map((col) => (col as HTMLElement).style.width),
      )
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: previous })
      HTMLElement.prototype.getBoundingClientRect = rect
    }
  }

  it("each table alone sizes its columns by its own rows: the columns start at different x", async () => {
    const [a, b] = await renderTables(undefined)
    expect(a).not.toEqual(b)
  })

  it("tables of one group share one set of column widths, from the group's widest content", async () => {
    const [a, b] = await renderTables("earn-assets")
    expect(a).toEqual(b)
    // Widest content 300 and 150; the 550px left shared out evenly.
    expect(a).toEqual(["575px", "425px"])
  })
})
