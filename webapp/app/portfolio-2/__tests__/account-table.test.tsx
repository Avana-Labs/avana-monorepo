import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { ActionIcon } from "@/app/components/action-icon"
import { TABLE_FIGURE_PX, type TableColumnKind } from "@/app/lib/ui/table-row-hover"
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
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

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
      // F17: Asset takes the rest of the row, never under the numbered identity's 204px.
      expect(pxAtMain(layout.widths[1]), table.name).toBeGreaterThanOrEqual(204 - 0.05)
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

  it("gives every value column one width (F17, even columns), each keeping room for its figure", () => {
    for (const table of TABLES) {
      const layout = accountTableLayout(table.kinds)
      const values = table.kinds.map((_, index) => pxAtMain(layout.widths[2 + index]))
      const even = Math.min(TABLE_FIGURE_PX, (MAIN_COLUMN_PX - 48 - 204 - ACCOUNT_ACTION_PX) / table.kinds.length)
      expect(values.reduce((sum, px) => sum + px, 0) + pxAtMain(layout.widths[1]), table.name).toBeCloseTo(MAIN_COLUMN_PX - 48 - ACCOUNT_ACTION_PX, 1)
      table.kinds.forEach((kind, index) => {
        expect(values[index], `${table.name} ${kind}`).toBeCloseTo(even, 1)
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
  it("keeps a row's name and captions to one line each, never a third line (Josue, 22 Dec 2026)", () => {
    render(
      <AccountTable columns={[{ id: "value", label: "Value", kind: "metric", showFrom: "phone" }]}>
        <AccountTableRow
          icon={<span />}
          title="WBTC / cbBTC / GHO"
          subtitle="Uniswap v3 · 0.05% · Full range"
          href="/loop"
          linkLabel="Open WBTC / cbBTC / GHO"
          cells={[<AccountFigure key="value" value="$1,000" caption="USDC · 5.21% APY" />]}
        />
      </AccountTable>,
    )
    for (const text of ["WBTC / cbBTC / GHO", "Uniswap v3 · 0.05% · Full range", "USDC · 5.21% APY"]) {
      const line = screen.getByText(text)
      expect(classesOf(line), text).toContain("truncate")
      expect(classesOf(line), text).not.toContain("break-words")
    }
    // The Asset column, after the #: its <col> at least 204px of the main column (F17: it takes the rest of the row).
    const assetCol = document.querySelectorAll("colgroup col")[1]
    expect(pxAtMain((assetCol as HTMLElement | undefined)?.style.width)).toBeGreaterThanOrEqual(204 - 0.05)
  })
})

// The Portfolio's row buttons (Swap, Pledge, Withdraw, Deposit, Borrow, Repay, Loop, Open, Unstake...) read as the list
// tables' split button: the action's icon, then its label.
describe("AccountAction", () => {
  it("leads with its action's icon, named by its label alone", () => {
    render(<AccountAction href="/actions/lend/withdraw" icon="withdraw" label="Withdraw" />)
    const link = screen.getByRole("link", { name: "Withdraw" })
    expect(link.getAttribute("href")).toBe("/actions/lend/withdraw")
    expect(link.textContent).toBe("Withdraw")
    expect(link.querySelector("[data-row-action]")?.firstElementChild?.tagName.toLowerCase()).toBe("svg")
    const { container } = render(<ActionIcon label="withdraw" className="size-3.5 shrink-0" />)
    expect(link.querySelector("svg")?.outerHTML).toBe(container.innerHTML)
  })

  it("opens the row's other actions, each with its icon, from the more button beside it", async () => {
    render(
      <AccountAction
        href="/actions/loop/loop"
        icon="loop"
        label="Loop"
        primary
        menuLabel="Manage WETH / USDC"
        menu={[
          { label: "Deleverage", icon: "deleverage", href: "/actions/loop/deleverage" },
          { label: "Close", icon: "close", href: "/actions/loop/close" },
        ]}
      />,
    )
    const more = screen.getByRole("button", { name: "Manage WETH / USDC" })
    // The Radix menu loads on the first click and opens itself.
    fireEvent.click(more)
    const items = await screen.findAllByRole("menuitem")
    expect(items.map((item) => item.textContent)).toEqual(["Deleverage", "Close", "More information"])
    expect(items[1]!.getAttribute("href")).toBe("/actions/loop/close")
    for (const item of items) expect(item.querySelector("svg")).not.toBeNull()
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
    const classes = narrowTableClass(3, 1).split(/\s+/)
    expect(classes).not.toContain("md:max-xl:[&_col]:!w-auto")
    expect(classes).toContain("md:max-xl:[&_col:nth-child(2)]:!w-[27%]")
    expect(classes).toContain("max-sm:[&_col]:!w-auto")
  })
})

// C49 (Josue 7 Dec 2026): the Portfolio's tables take the list tables' phone look: #, the asset and one figure its
// header's menu picks, the column marked "phone" first.
describe("a Portfolio table on a phone", () => {
  it("keeps #, the asset and one value column, which its header's menu switches for every row", () => {
    render(
      <AccountTable
        columns={[
          { id: "collateral", label: "Collateral", kind: "metric", showFrom: "sm" },
          { id: "debt", label: "Debt", kind: "metric", showFrom: "phone" },
          { id: "health", label: "Health factor", kind: "compact", showFrom: "sm" },
        ]}
      >
        <AccountTableRow
          icon={null}
          title="WETH / USDC"
          subtitle="Uniswap v3"
          cells={[
            <AccountFigure key="collateral" value="$1,000" caption="$600 available" />,
            <AccountFigure key="debt" value="$400" />,
            <AccountFigure key="health" value="2.10" />,
          ]}
        />
      </AccountTable>,
    )
    const table = screen.getByRole("table")
    const [header, row] = within(table).getAllByRole("row")
    const headers = Array.from(header!.children)
    const cells = Array.from(row!.children)
    // The # shows on phones (28px) and from xl; the actions only from xl.
    for (const cell of [headers[0], cells[0]]) {
      expect(classesOf(cell)).toEqual(expect.arrayContaining(["sm:max-xl:hidden", "max-sm:pl-1"]))
      expect(classesOf(cell)).not.toContain("max-xl:hidden")
    }
    expect(classesOf(table)).toEqual(
      expect.arrayContaining([
        "max-sm:[&_col:first-child]:!table-column",
        "max-sm:[&_col:first-child]:!w-7",
        "max-sm:[&_col:nth-child(3)]:hidden",
      ]),
    )
    // Debt first: the one value column a phone shows, right-aligned and ending the strip; the others hide there.
    const shown = (index: number) => !classesOf(cells[2 + index]).includes("max-sm:hidden")
    expect([0, 1, 2].map(shown)).toEqual([false, true, false])
    expect(classesOf(cells[3])).toContain("max-sm:text-right")
    expect(classesOf(headers[3])).toContain("max-sm:rounded-r-lg")
    // F30 (Josue, 23 Dec): a phone keeps the caption under its figure, as every width does: one line, cut, never hidden.
    const caption = classesOf(screen.getByText("$600 available"))
    expect(caption).toContain("truncate")
    expect(caption.some((name) => /^max-(sm|md):hidden$/.test(name) || name === "hidden")).toBe(false)

    const trigger = headers[3]!.querySelector("[data-testid=phone-figure-menu]")!
    expect(trigger.textContent).toBe("Debt")
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["Collateral", "Debt", "Health factor"])
    pickFromMenu(trigger, "Health factor")
    const [nextHeader, nextRow] = within(table).getAllByRole("row")
    const next = Array.from(nextRow!.children)
    expect([2, 3, 4].map((index) => !classesOf(next[index]).includes("max-sm:hidden"))).toEqual([false, false, true])
    expect(nextHeader!.children[4]!.querySelector("[data-testid=phone-figure-menu]")!.textContent).toBe("Health factor")
    expect(classesOf(table)).toEqual(expect.arrayContaining(["max-sm:[&_col:nth-child(4)]:hidden"]))
    expect(classesOf(table)).not.toContain("max-sm:[&_col:nth-child(5)]:hidden")
  })
})
