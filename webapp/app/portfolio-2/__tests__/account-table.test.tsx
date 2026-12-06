import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { ActionIcon } from "@/app/components/action-icon"
import { TABLE_COLUMN_MIN_PX, type TableColumnKind } from "@/app/lib/ui/table-row-hover"
import {
  ACCOUNT_ACTION_PX,
  ACCOUNT_TABLE_REFERENCE_PX,
  AccountAction,
  AccountFigure,
  AccountTable,
  AccountTableRow,
  accountTableLayout,
  narrowTableClass,
} from "../tabs/account-table"

afterEach(cleanup)

/** The Portfolio's main column at the page's full width (1440 and 1280). */
const MAIN_COLUMN_PX = ACCOUNT_TABLE_REFERENCE_PX
const pxAtMain = (width: string | undefined) => (Number.parseFloat(width ?? "0") / 100) * MAIN_COLUMN_PX
const classesOf = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/)

/** Every Portfolio table's value columns, by kind, as its tab lists them. */
const TABLES: ReadonlyArray<{ name: string; kinds: TableColumnKind[] }> = [
  { name: "Wallet tokens", kinds: ["metric", "metricWide"] },
  { name: "Wallet pools", kinds: ["compact", "compact", "metric"] },
  { name: "Earn deposits", kinds: ["metric", "compact", "metric"] },
  { name: "Earn available", kinds: ["compact", "metric"] },
  { name: "Borrow accounts", kinds: ["metric", "metric", "compact"] },
  { name: "Loop accounts", kinds: ["metric", "compact", "compact"] },
  { name: "Loop available", kinds: ["metric", "compact", "compact"] },
]

/**
 * What a pair's name has beside it in the Asset cell after the #: the cell's 32px padding and the 56px overlapped pair
 * icon with its 12px gap.
 */
const PAIR_CELL_OVERHEAD_PX = 32 + 56 + 12

/** The widest split button, "Withdraw": its label, the divider and icon with their gaps, its padding and border. */
const WIDEST_ROW_BUTTON_PX = 122

// The owner's Portfolio (3 Dec 2026): its tables had no # column, unlike /lend's, /borrow's and the detail pages', and
// the Withdraw button was cut at its right end in a 104px cell.
describe("Portfolio table columns at 1440 and 1280", () => {
  it("numbers every table and fits it whole in the main column", () => {
    for (const table of TABLES) {
      const layout = accountTableLayout(table.kinds)
      expect(layout.kinds, table.name).toEqual(["indexCompact", "identityCompactIndexed", ...table.kinds, "actionCompact"])
      expect(layout.minWidth, table.name).toBeLessThanOrEqual(MAIN_COLUMN_PX)
      const total = layout.widths.reduce((sum, width) => sum + Number.parseFloat(width), 0)
      expect(Math.abs(total - 100), table.name).toBeLessThan(0.01)
      expect(pxAtMain(layout.widths[0]), table.name).toBeCloseTo(48, 1)
      expect(pxAtMain(layout.widths[1]), table.name).toBeCloseTo(204, 1)
      expect(pxAtMain(layout.widths.at(-1)), table.name).toBeCloseTo(ACCOUNT_ACTION_PX, 1)
    }
  })

  it("holds the widest row button whole in its column, after the cell's 20px right padding", () => {
    expect(ACCOUNT_ACTION_PX - 20).toBeGreaterThanOrEqual(WIDEST_ROW_BUTTON_PX)
    render(
      <AccountTable columns={[{ id: "value", label: "Value", kind: "metric", showFrom: "phone" }]}>
        <AccountTableRow
          icon={<span />}
          title="WBTC"
          subtitle="1.05 WBTC"
          href="/actions/lend/withdraw"
          cells={[<AccountFigure key="value" value="$1,000" />]}
          action={<AccountAction href="/actions/lend/withdraw" icon="withdraw" label="Withdraw" />}
        />
      </AccountTable>,
    )
    const cell = screen.getByRole("link", { name: "Withdraw" }).closest("td")
    expect(classesOf(cell)).toEqual(expect.arrayContaining(["pl-0", "pr-5"]))
  })

  it("shares the rest between the value columns by their kinds, each keeping room for its figure", () => {
    for (const table of TABLES) {
      const layout = accountTableLayout(table.kinds)
      const values = table.kinds.map((_, index) => pxAtMain(layout.widths[2 + index]))
      expect(values.reduce((sum, px) => sum + px, 0), table.name).toBeCloseTo(MAIN_COLUMN_PX - 48 - 204 - ACCOUNT_ACTION_PX, 1)
      table.kinds.forEach((kind, index) => {
        const share = TABLE_COLUMN_MIN_PX[kind] / table.kinds.reduce((sum, k) => sum + TABLE_COLUMN_MIN_PX[k], 0)
        expect(values[index], `${table.name} ${kind}`).toBeCloseTo(share * (MAIN_COLUMN_PX - 48 - 204 - ACCOUNT_ACTION_PX), 1)
        // A 15px figure ("$54,543.62", "12.34%") with the cell's 32px padding.
        expect(values[index], `${table.name} ${kind}`).toBeGreaterThanOrEqual(90)
      })
    }
  })

  it("gives a pair's name ('WBTC / cbBTC', about 101px at 15px) room on one line beside its pair icon", () => {
    for (const table of TABLES) {
      const asset = pxAtMain(accountTableLayout(table.kinds).widths[1])
      expect(asset - PAIR_CELL_OVERHEAD_PX, table.name).toBeGreaterThanOrEqual(101)
    }
  })

  it("numbers the rows from 1 under a # header", () => {
    render(
      <AccountTable columns={[{ id: "value", label: "Value", kind: "metric", showFrom: "phone" }]}>
        {["WBTC", "USDC"].map((symbol, index) => (
          <AccountTableRow
            key={symbol}
            index={index}
            icon={<span />}
            title={symbol}
            subtitle=""
            cells={[<AccountFigure key="value" value="$1,000" />]}
          />
        ))}
      </AccountTable>,
    )
    expect(screen.getByRole("columnheader", { name: "#" })).toBeTruthy()
    const numbers = screen.getAllByTestId("portfolio2-account-row").map((row) => row.querySelector("td")?.textContent)
    expect(numbers).toEqual(["1", "2"])
  })

  // SW6 (Josue, 5 Dec): never cut; a name or caption too long for its column wraps onto a further line.
  it("draws a row's name and caption whole, a longer one wrapping rather than ending in an ellipsis", () => {
    render(
      <AccountTable columns={[{ id: "value", label: "Value", kind: "metric", showFrom: "phone" }]}>
        <AccountTableRow
          icon={<span />}
          title="WBTC / cbBTC / GHO"
          subtitle="Uniswap v3 · 0.05% · Full range"
          href="/loop"
          linkLabel="Open WBTC / cbBTC / GHO"
          cells={[<AccountFigure key="value" value="$1,000" caption="USDC · 5.21% APR" />]}
        />
      </AccountTable>,
    )
    for (const text of ["WBTC / cbBTC / GHO", "Uniswap v3 · 0.05% · Full range", "USDC · 5.21% APR"]) {
      const line = screen.getByText(text)
      expect(classesOf(line), text).toContain("break-words")
      expect(classesOf(line), text).not.toContain("truncate")
    }
    // The Asset column, after the #: its <col> at 204px of the main column.
    const assetCol = document.querySelectorAll("colgroup col")[1]
    expect(pxAtMain((assetCol as HTMLElement | undefined)?.style.width)).toBeCloseTo(204, 1)
  })
})

// The Portfolio's row buttons (Swap, Pledge, Withdraw, Deposit, Borrow, Repay, Loop, Open, Unstake...) read as the list
// tables' split button: the label, a thin divider, then the action's icon.
describe("AccountAction", () => {
  it("ends on its action's icon after a divider, named by its label alone", () => {
    render(<AccountAction href="/actions/lend/withdraw" icon="withdraw" label="Withdraw" />)
    const link = screen.getByRole("link", { name: "Withdraw" })
    expect(link.getAttribute("href")).toBe("/actions/lend/withdraw")
    expect(link.textContent).toBe("Withdraw")
    expect(link.querySelector("[data-row-action-divider]")?.getAttribute("aria-hidden")).toBe("true")
    const { container } = render(<ActionIcon label="withdraw" className="size-3.5 shrink-0" />)
    expect(link.querySelector("svg")?.outerHTML).toBe(container.innerHTML)
  })

  it("keeps the label alone for an action with no icon name", () => {
    render(<AccountAction href="/support-center" icon="" label="Request support" />)
    const link = screen.getByRole("link", { name: "Request support" })
    expect(link.querySelector("svg")).toBeNull()
    expect(link.querySelector("[data-row-action-divider]")).toBeNull()
  })
})

// SW5 (5 Dec): from md to xl every column was auto width, so Health factor took as much room as Collateral and Debt and
// their sub-lines ("$18,297 available", "USDC · 5.21% APR") truncated. The value columns now keep their xl proportions.
describe("the table between md and xl", () => {
  it("keeps the value columns' proportional widths and narrows the Asset column", () => {
    const classes = narrowTableClass(["sm", "phone", "sm"]).split(/\s+/)
    expect(classes).not.toContain("md:max-xl:[&_col]:!w-auto")
    expect(classes).toContain("md:max-xl:[&_col:nth-child(2)]:!w-[27%]")
    expect(classes).toContain("max-sm:[&_col]:!w-auto")
  })
})
