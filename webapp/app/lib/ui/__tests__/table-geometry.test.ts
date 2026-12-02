import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  TABLE_BASE,
  TABLE_BODY_ROW,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PRIMARY,
  TABLE_COLUMN_MIN_PX,
  TABLE_COLUMN_PHONE_CLASS,
  TABLE_HEADER_ROW,
  MARKET_TABLE_REFERENCE_PX,
  DASHBOARD_TABLE_REFERENCE_PX,
  tableAriaSort,
  tableColumnLayout,
  tableStickyCell,
} from "@/app/lib/ui/table-row-hover"

describe("desktop table geometry", () => {
  it("uses one header strip (height, rounded ends, sentence case) and row height", () => {
    expect(TABLE_HEADER_ROW).toContain("[&>th]:h-11")
    expect(TABLE_HEADER_ROW).toContain("[&>th]:bg-table-header")
    expect(TABLE_HEADER_ROW).toContain("[&>th:first-child]:rounded-l-lg")
    expect(TABLE_HEADER_ROW).toContain("[&>th:last-child]:rounded-r-lg")
    expect(TABLE_HEADER_ROW).toContain("[&>th]:!normal-case")
    expect(TABLE_HEADER_ROW).toContain("font-normal")
    expect(TABLE_BODY_ROW).toBe("h-[72px]")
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

  it("matches the Dashboard reference width to its grid at the 1120px page width", () => {
    const page = readFileSync(resolve(__dirname, "../../../dashboard/dashboard-page-client.tsx"), "utf8")
    expect(page).toContain("lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-12")
    expect(DASHBOARD_TABLE_REFERENCE_PX).toBe(1120 - 360 - 48)
  })
})
