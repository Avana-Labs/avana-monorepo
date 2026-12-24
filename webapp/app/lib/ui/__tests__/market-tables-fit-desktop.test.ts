import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  MARKET_TABLE_REFERENCE_PX,
  MARKET_TABLE_TIER_PX,
  TABLE_ACTION_BUTTON,
  fittedTableLayout,
  type TableColumnSpec,
} from "@/app/lib/ui/table-row-hover"

/**
 * Desktop has room: a market list never scrolls sideways or shows scroll arrows there (Josue, 22 Dec 2026). Reads each
 * table's real column list from its file, so widening a column (say, for a long asset name) can't quietly push the
 * table past its row.
 */
const TABLES: Record<string, { file: string; start: string; end: string }> = {
  lend: { file: "../../../earn/components/lend-asset-spokes.tsx", start: "const LEND_LAYOUTS", end: "export const LEND_TABLE_LAYOUT" },
  loan: { file: "../../../borrow/components/borrowable-assets-table.tsx", start: "const LOAN_LAYOUTS", end: "export const LOAN_TABLE_LAYOUT" },
  collateral: {
    file: "../../../borrow/components/collateral-pools-table.tsx",
    start: "const COLLATERAL_LAYOUTS",
    end: "export const COLLATERAL_TABLE_LAYOUT",
  },
}

function columnsOf({ file, start, end }: (typeof TABLES)[string]): Record<string, TableColumnSpec> {
  const source = readFileSync(resolve(__dirname, file), "utf8")
  const block = source.slice(source.indexOf(start), source.indexOf(end))
  const columns: Record<string, TableColumnSpec> = {}
  for (const [, name, body] of block.matchAll(/(\w+): \{ (kind: "[^}]+)\}/g)) {
    const kind = /kind: "(\w+)"/.exec(body)![1]
    const from = /from: "(\w+)"/.exec(body)?.[1]
    const phonePx = /phonePx: (\d+)/.exec(body)?.[1]
    const contentPx = /contentPx: (\d+)/.exec(body)?.[1]
    columns[name] = {
      kind,
      ...(from ? { from } : {}),
      ...(phonePx ? { phonePx: Number(phonePx) } : {}),
      ...(contentPx ? { contentPx: Number(contentPx) } : {}),
    } as TableColumnSpec
  }
  return columns
}

describe("market tables on desktop", () => {
  for (const [name, table] of Object.entries(TABLES)) {
    it(`${name} fits its row whole from lg up, with every column, so it never scrolls`, () => {
      const columns = columnsOf(table)
      expect(Object.keys(columns).length).toBeGreaterThan(4)
      const layout = fittedTableLayout(columns)
      expect(layout.minWidth).toBeLessThanOrEqual(MARKET_TABLE_REFERENCE_PX)
      expect(layout.fit.minWidths.lg).toBeLessThanOrEqual(MARKET_TABLE_TIER_PX.lg)
    })

    // Measured from the page, the columns moved each time a number arrived (Josue, 24 Dec): they are known up front.
    it(`${name} states each column's widest content, so its columns never move while it loads`, () => {
      const columns = columnsOf(table)
      const figures = Object.entries(columns).filter(([, column]) => !["index", "action", "actionMore"].includes(column.kind))
      for (const [id, column] of figures) expect(column.contentPx, id).toBeGreaterThan(0)
      const { widths } = fittedTableLayout(columns)
      expect(widths.filter((width) => width === "auto")).toHaveLength(1)
      expect(widths.every((width) => width === "auto" || /^[\d.]+(px|%)$/.test(width))).toBe(true)
    })
  }
})

describe("long words in a market list", () => {
  it("give Borrow's fee heading one line at 1440 with a wallet connected (\"Gebühren-APY\" is 88px at 13px)", () => {
    const columns = columnsOf(TABLES.collateral!)
    const at = Object.keys(columns).indexOf("apr")
    const width = (Number.parseFloat(fittedTableLayout(columns).widths[at]!) / 100) * MARKET_TABLE_REFERENCE_PX
    // Its own 16px start inset; the next heading brings the gap after it.
    expect(width - 16).toBeGreaterThanOrEqual(110)
  })

  it("never squeeze a row's button into its label (\"Verpfänden\")", () => {
    expect(TABLE_ACTION_BUTTON.split(" ")).toContain("shrink-0")
  })
})
