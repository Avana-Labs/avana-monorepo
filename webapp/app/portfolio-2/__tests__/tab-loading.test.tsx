import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { TabStat, TabStatLoading, TAB_STATS_GRID_CLASS } from "../list-primitives"
import { ListTabLoading, SpokeTabLoading } from "../tabs/tab-loading"
import { BorrowTab } from "../tabs/borrow-tab"

afterEach(cleanup)

const read = (file: string) => readFileSync(resolve(__dirname, "..", file), "utf8")

// T1 (3 Dec 2026): a Portfolio 2 tab drew the old Dashboard's three generic bars while its positions loaded, nothing
// like the tab that replaced them. The placeholder is now the tab's own frame: the row of four figures, the list
// heading and rows, or the Spoke card, with bars for the values.
describe("Portfolio 2 tab placeholders", () => {
  it("draws a figure's cell, label and value line as TabStat does", () => {
    const stat = render(<TabStat label="Total supplied" value="$1.20M" />).container.firstElementChild!
    const loading = render(<TabStatLoading label="Total supplied" />).container.firstElementChild!
    expect(loading.className).toBe(stat.className)
    expect(loading.children[0]!.className).toBe(stat.children[0]!.className)
    expect(loading.children[0]!.textContent).toBe("Total supplied")
    // The value line keeps the figure's size (a short figure is 20px), so the row is as tall as the loaded one.
    expect(loading.children[1]!.className).toBe(stat.children[1]!.className)
  })

  // P32: the list under the heading is the tab's own table, its columns and compact rows (numbered for the tokens).
  it("lays out the Earn and Wallet placeholders like the tabs: four figures, then a table under its heading", () => {
    render(
      <ListTabLoading
        stats={["A", "B", "C", "D"]}
        heading="My deposits"
        columns={[
          { id: "supplied", label: "Supplied", kind: "metric", showFrom: "phone", phoneLabel: "APY" },
          { id: "apy", label: "APY", kind: "compact", showFrom: "sm" },
        ]}
        indexed
        onRetry={() => {}}
      />,
    )
    const tab = screen.getByTestId("portfolio2-tab-loading")
    expect(tab.className).toBe("space-y-8")
    expect(tab.firstElementChild!.className).toBe(TAB_STATS_GRID_CLASS)
    expect(tab.firstElementChild!.children).toHaveLength(4)
    expect(tab.querySelector("h3")?.textContent).toBe("My deposits")
    expect(tab.querySelectorAll("thead th")).toHaveLength(5)
    const rows = screen.getAllByTestId("portfolio2-account-row-loading")
    expect(rows).toHaveLength(3)
    // DS1: the rows every table has (the Loop table's 66px).
    expect(rows[0]!.className).toBe("h-[66px]")
    // The #, the asset, two figures and the row button.
    expect(rows[0]!.querySelectorAll("td")).toHaveLength(5)
    expect(tab.hasAttribute("inert")).toBe(true)
    // Both tabs draw their figures in the same grid.
    for (const file of ["tabs/earn-tab.tsx", "tabs/wallet-tab.tsx"]) {
      expect(read(file)).toContain("<div className={TAB_STATS_GRID_CLASS}>")
    }
  })

  it("draws the Borrow tab's Spoke card while its accounts load", () => {
    render(<BorrowTab groups={[]} loaded={false} />)
    const tab = screen.getByTestId("portfolio2-tab-loading")
    expect(tab.className).toBe("space-y-4")
    expect(tab.querySelector("section")?.className).toContain("rounded-radius-card border border-border")
  })

  // P28: the Spoke card's frame is the account table the tab draws: its own column headings over compact 48px rows.
  it("draws the Borrow tab's account table under its own columns, in compact rows", () => {
    render(<BorrowTab groups={[]} loaded={false} />)
    const tab = screen.getByTestId("portfolio2-tab-loading")
    // A header's label from sm: a phone figure's header also names its sub-line on phones (M1, P32).
    const headings = Array.from(tab.querySelectorAll("th")).map(
      (cell) => (cell.querySelector(":scope > span.max-sm\\:hidden") ?? cell).textContent,
    )
    expect(headings).toEqual(["Asset", "Collateral", "Debt", "Health factor", "Quick actions"])
    const rows = screen.getAllByTestId("portfolio2-account-row-loading")
    expect(rows).toHaveLength(2)
    expect(rows[0]!.className).toBe("h-[66px]")
    // One cell per column: the asset, three figures and the row button.
    expect(rows[0]!.querySelectorAll("td")).toHaveLength(5)
  })

  it("offers Try again when the load takes long", async () => {
    vi.useFakeTimers()
    try {
      const onRetry = vi.fn()
      render(<SpokeTabLoading onRetry={onRetry} columns={[]} />)
      await act(async () => {
        vi.advanceTimersByTime(12_000)
      })
      fireEvent.click(screen.getByRole("button", { name: "Try again" }))
      expect(onRetry).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
