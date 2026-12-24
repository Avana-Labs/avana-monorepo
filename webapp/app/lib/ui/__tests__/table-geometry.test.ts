import { describe, expect, it } from "vitest"
import {
  TABLE_BASE,
  TABLE_BODY_ROW,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PRIMARY,
  TABLE_COLUMN_MIN_PX,
  TABLE_COLUMN_PHONE_CLASS,
  TABLE_FIT_COL_CLASS,
  TABLE_FIT_MIN_WIDTH_CLASS,
  TABLE_HEADER_ROW,
  TABLE_HIDDEN_BELOW,
  TABLE_PHONE_FIGURE_CELL,
  TABLE_PHONE_SUBLINE,
  MARKET_TABLE_REFERENCE_PX,
  MARKET_TABLE_TIER_PX,
  DASHBOARD_TABLE_REFERENCE_PX,
  PHONE_TABLE_ROW_PX,
  fittedTableLayout,
  tableAriaSort,
  evenTableColumnLayout,
  tableColumnLayout,
  tableStickyCell,
  type TableColumnSpec,
} from "@/app/lib/ui/table-row-hover"

describe("desktop table geometry", () => {
  // DS1: every table's format: a 34px strip of 13px labels (6px over and under), 66px rows, 15px text.
  it("uses one header strip (height, rounded ends, sentence case) and row height", () => {
    expect(TABLE_HEADER_ROW).toContain("[&>th]:h-[34px]")
    expect(TABLE_HEADER_ROW).toContain("[&>th]:py-1.5")
    expect(TABLE_HEADER_ROW).toContain("[&>th]:text-[13px]")
    expect(TABLE_HEADER_ROW).not.toContain("h-11")
    expect(TABLE_HEADER_ROW).toContain("[&>th]:bg-table-header")
    expect(TABLE_HEADER_ROW).toContain("[&>th:first-child]:rounded-s-lg")
    expect(TABLE_HEADER_ROW).toContain("[&>th:last-child]:rounded-e-lg")
    expect(TABLE_HEADER_ROW).toContain("[&>th]:!normal-case")
    expect(TABLE_HEADER_ROW).toContain("font-normal")
    expect(TABLE_BODY_ROW).toBe("h-[66px]")
    expect(TABLE_BASE).toBe("text-[12px]")
    expect(TABLE_CELL_PRIMARY).toContain("text-[15px]")
    expect(TABLE_CELL_PRIMARY).toContain("font-normal")
  })

  it("reports aria-sort only for the active column", () => {
    expect(tableAriaSort(false, "asc")).toBe("none")
    expect(tableAriaSort(true, "asc")).toBe("ascending")
    expect(tableAriaSort(true, "desc")).toBe("descending")
  })

  it("keeps token amounts on one line in numeric cells", () => {
    expect(TABLE_CELL_NUMERIC).toContain("whitespace-nowrap")
  })
})

describe("shared column layout", () => {
  const pct = (width: string) => Number.parseFloat(width)

  it("gives index, identity, and action the same share on every table so pinned edges line up", () => {
    const a = tableColumnLayout(["index", "identity", "compact", "metric", "gauge", "metric", "action"])
    const b = tableColumnLayout(["index", "identity", "compact", "metric", "compact", "compact", "gauge", "action"])
    expect(a.widths.slice(0, 2)).toEqual(b.widths.slice(0, 2))
    expect(a.widths.at(-1)).toBe(b.widths.at(-1))
    // At the reference width the anchors are exactly their px widths.
    expect((pct(a.widths[1]) / 100) * MARKET_TABLE_REFERENCE_PX).toBeCloseTo(TABLE_COLUMN_MIN_PX.identity, 0)
  })

  it("fills 100% and sets min width where the tightest column hits its minimum", () => {
    const layout = tableColumnLayout([
      "index",
      "identity",
      "compact",
      "metric",
      "compact",
      "compact",
      "gauge",
      "action",
    ])
    expect(layout.widths.reduce((sum, width) => sum + pct(width), 0)).toBeCloseTo(100, 1)
    // Every data column is at least its minimum at minWidth, and it fits the reference width.
    const gauge = (pct(layout.widths[6]) / 100) * layout.minWidth
    expect(gauge).toBeGreaterThanOrEqual(TABLE_COLUMN_MIN_PX.gauge - 0.5)
    expect(layout.minWidth).toBeLessThanOrEqual(MARKET_TABLE_REFERENCE_PX)
  })

  it("pins the identity column with an opaque background and no divider line", () => {
    expect(tableStickyCell("body")).toContain("left-0")
    expect(tableStickyCell("body")).toContain("bg-background")
    expect(tableStickyCell("body")).not.toContain("after:w-px")
    expect(tableStickyCell("body")).not.toContain("group-hover:bg-hover")
  })

  it("gives every column kind a fixed phone width and hides the index column on phones", () => {
    const layout = tableColumnLayout(["index", "identity", "compact", "action"])
    expect(layout.kinds).toEqual(["index", "identity", "compact", "action"])
    expect(TABLE_COLUMN_PHONE_CLASS.index).toBe("max-md:hidden")
    expect(TABLE_COLUMN_PHONE_CLASS.indexCompact).toBe("max-md:hidden")
    for (const kind of Object.keys(TABLE_COLUMN_MIN_PX) as Array<keyof typeof TABLE_COLUMN_MIN_PX>) {
      if (kind !== "index" && kind !== "indexCompact") {
        expect(TABLE_COLUMN_PHONE_CLASS[kind]).toMatch(/^max-md:!w-\[\d+px\]$/)
      }
    }
  })

  it("fits every indexed dashboard table in the dashboard column without scrolling", () => {
    const layouts = [
      ["indexCompact", "identityCompactIndexed", "metric", "metric", "actionCompact"],
      ["indexCompact", "identityCompactIndexed", "compact", "metric", "metric", "arrow"],
      ["indexCompact", "identityCompactIndexed", "metric", "compact", "actionPhone2"],
      ["indexCompact", "identityCompactIndexed", "metric", "metricWide", "actionCompact"],
      ["indexCompact", "identityCompactIndexed", "compact", "compact", "metric"],
      ["indexCompact", "identityCompactIndexed", "metric", "compact", "metric"],
    ] as const
    for (const kinds of layouts) {
      expect(tableColumnLayout(kinds, { referenceWidth: DASHBOARD_TABLE_REFERENCE_PX }).minWidth).toBeLessThanOrEqual(
        DASHBOARD_TABLE_REFERENCE_PX,
      )
    }
  })

})

// M1 (3 Dec 2026): phone tables cut their third column mid-number and scrolled under arrows. A fitted table drops
// columns instead: phones keep the asset and one figure (the second figure as its sub-line), each wider breakpoint
// only the columns that fit whole, and from xl it is the full table it was.
describe("fitted table layout", () => {
  const pct = (width: string | undefined) => Number.parseFloat(width ?? "NaN")
  const TIERS = ["sm", "md", "lg"] as const
  /** The market tables' columns (Lend's, Borrowable's and Collateral's), as their files declare them. */
  const MARKET_TABLES: Record<string, Record<string, TableColumnSpec>> = {
    lend: {
      index: { kind: "index", from: "xl" },
      asset: { kind: "identity" },
      apy: { kind: "compact", phonePx: 156 },
      deposits: { kind: "metric", from: "sm" },
      utilization: { kind: "gauge", from: "lg" },
      available: { kind: "metric", from: "lg" },
      action: { kind: "action", from: "md" },
    },
    borrowable: {
      index: { kind: "index", from: "xl" },
      asset: { kind: "identity" },
      apr: { kind: "compact", phonePx: 168 },
      borrows: { kind: "metric", from: "lg" },
      utilization: { kind: "gauge", from: "lg" },
      available: { kind: "metric", from: "sm" },
      action: { kind: "action", from: "md" },
    },
    collateral: {
      index: { kind: "index", from: "xl" },
      asset: { kind: "identity" },
      apr: { kind: "compact", phonePx: 168 },
      pledged: { kind: "metric", from: "lg" },
      ltv: { kind: "compact", from: "sm" },
      utilization: { kind: "gauge", from: "lg" },
      action: { kind: "action", from: "md" },
    },
  }

  it("keeps the full table from xl exactly as evenTableColumnLayout lays it out", () => {
    for (const columns of Object.values(MARKET_TABLES)) {
      const fitted = fittedTableLayout(columns)
      const plain = evenTableColumnLayout(Object.values(columns).map((column) => column.kind))
      expect(fitted.widths).toEqual(plain.widths)
      expect(fitted.minWidth).toBe(plain.minWidth)
      expect(fitted.kinds).toEqual(plain.kinds)
    }
  })

  it("fits every breakpoint's columns whole in its narrowest row, filling it exactly", () => {
    for (const [name, columns] of Object.entries(MARKET_TABLES)) {
      const { fit } = fittedTableLayout(columns)
      for (const tier of TIERS) {
        // Each breakpoint's min width fits its narrowest container, so it never scrolls (no half-cut column).
        expect(fit.minWidths[tier], `${name} at ${tier}`).toBeLessThanOrEqual(MARKET_TABLE_TIER_PX[tier])
        expect(fit.tableVars[`--table-min-${tier}`]).toBe(`${fit.minWidths[tier]}px`)
        // F17 even columns: the identity column takes the rest of the row ("auto"), every other shown column a px width.
        const shown = fit.columnVars.map((vars) => vars[`--table-col-${tier}`]).filter((width) => width !== undefined)
        expect(shown.filter((width) => width === "auto"), `${name} at ${tier}`).toHaveLength(1)
        expect(shown.filter((width) => width !== "auto").every((width) => /^\d+px$/.test(String(width))), `${name} at ${tier}`).toBe(true)
      }
      // And the full table fits the 1120px content column from xl.
      expect(fittedTableLayout(columns).minWidth).toBeLessThanOrEqual(MARKET_TABLE_REFERENCE_PX)
    }
  })

  it("shows the columns whose breakpoint has been reached, and hides the rest on <col>, <th> and <td>", () => {
    const layout = fittedTableLayout(MARKET_TABLES.lend)
    const shownAt = (tier: (typeof TIERS)[number] | "phone") =>
      Object.keys(MARKET_TABLES.lend).filter((_, index) => layout.fit.columnVars[index]?.[`--table-col-${tier}`] !== undefined)
    expect(shownAt("phone")).toEqual(["asset", "apy"])
    expect(shownAt("sm")).toEqual(["asset", "apy", "deposits"])
    expect(shownAt("md")).toEqual(["asset", "apy", "deposits", "action"])
    expect(shownAt("lg")).toEqual(["asset", "apy", "deposits", "utilization", "available", "action"])
    expect(layout.fit.columnClasses).toEqual([
      TABLE_HIDDEN_BELOW.xl,
      "",
      "",
      TABLE_HIDDEN_BELOW.sm,
      TABLE_HIDDEN_BELOW.lg,
      TABLE_HIDDEN_BELOW.lg,
      TABLE_HIDDEN_BELOW.md,
    ])
    expect(layout.cell).toEqual({
      index: "max-xl:hidden",
      asset: "",
      apy: "",
      deposits: "max-sm:hidden",
      utilization: "max-lg:hidden",
      available: "max-lg:hidden",
      action: "max-md:hidden",
    })
  })

  it("gives the phone figure its phone width and the asset the rest of the row", () => {
    for (const columns of Object.values(MARKET_TABLES)) {
      const { fit } = fittedTableLayout(columns)
      const keys = Object.keys(columns)
      const phone = fit.columnVars.map((vars) => vars["--table-col-phone"])
      const assetWidth = pct(phone[keys.indexOf("asset")])
      const figureKey = keys.find((key) => key !== "asset" && columns[key]?.from === undefined) ?? ""
      const figureWidth = pct(phone[keys.indexOf(figureKey)])
      expect(figureWidth).toBeCloseTo(((columns[figureKey]?.phonePx ?? 0) / PHONE_TABLE_ROW_PX) * 100, 2)
      expect(assetWidth + figureWidth).toBeCloseTo(100, 2)
      // At 390px the asset column keeps at least the 196px a pair's icons and a "crvUSD / USDC" name need.
      expect((assetWidth / 100) * PHONE_TABLE_ROW_PX).toBeGreaterThanOrEqual(196)
    }
  })

  it("rounds the header strip on whichever cells start and end each breakpoint's row", () => {
    const { header } = fittedTableLayout(MARKET_TABLES.lend)
    // The asset cell starts the row below xl (the # column shows from xl).
    expect(header.asset.split(" ")).toEqual(
      expect.arrayContaining(["max-sm:rounded-s-lg", "sm:max-md:rounded-s-lg", "md:max-lg:rounded-s-lg", "lg:max-xl:rounded-s-lg"]),
    )
    // The APY ends a phone's row, Total deposits sm's, and the Deposit action md's and lg's.
    expect(header.apy).toBe("max-sm:rounded-e-lg")
    expect(header.deposits).toBe("max-sm:hidden sm:max-md:rounded-e-lg")
    expect(header.action).toBe("max-md:hidden md:max-lg:rounded-e-lg lg:max-xl:rounded-e-lg")
    expect(header.index).toBe("max-xl:hidden")
  })

  it("names the custom properties ScrollableTable sets, and styles the phone figure and its sub-line", () => {
    for (const tier of ["phone", "sm", "md", "lg"]) expect(TABLE_FIT_COL_CLASS).toContain(`var(--table-col-${tier})`)
    for (const tier of TIERS) expect(TABLE_FIT_MIN_WIDTH_CLASS).toContain(`var(--table-min-${tier})`)
    expect(TABLE_FIT_MIN_WIDTH_CLASS).toContain("max-sm:!min-w-0")
    expect(TABLE_PHONE_FIGURE_CELL).toContain("max-sm:text-right")
    // The shared phone sub-line: 12px, muted, tabular figures, phones only.
    for (const name of ["text-xs", "text-muted-foreground", "tabular-nums", "sm:hidden"]) {
      expect(TABLE_PHONE_SUBLINE.split(" ")).toContain(name)
    }
  })
})
