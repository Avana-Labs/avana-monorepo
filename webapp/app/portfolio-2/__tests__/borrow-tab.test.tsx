import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { groupBorrowAccountsBySpoke, type MarketPlacement } from "../borrow-groups"
import { BorrowTab } from "../tabs/borrow-tab"
import { GroupTitle } from "../tabs/group-primitives"

afterEach(cleanup)

function pool(id: string, collateralUsd: number) {
  return {
    id,
    name: id === "c" ? "WETH / USDC" : `${id.toUpperCase()} / USDT`,
    venue: "Uniswap v3",
    category: "lp",
    collateralUsd,
    maxLtv: 70,
    borrowPowerUsd: collateralUsd * 0.7,
    liquidationUsd: collateralUsd * 0.8,
    pairApr: 10,
    visuals: [
      { symbol: "WETH", shortLabel: "WE", bgClassName: "", textClassName: "" },
      { symbol: "USDC", shortLabel: "US", bgClassName: "", textClassName: "" },
    ],
  } as unknown as SupplyRowContext["pool"]
}

function supply(id: string, collateralUsd: number, healthFactor: number, borrowedUsd: number): SupplyRowContext {
  return {
    pool: pool(id, collateralUsd),
    borrowedUsd,
    remainingBorrowPowerUsd: collateralUsd * 0.7 - borrowedUsd,
    liquidationThresholdUsd: collateralUsd * 0.8,
    healthFactor,
    pairApr: 10,
    feesUsd: 0,
    feesLabel: "",
  }
}

function debt(id: string, collateralUsd: number, borrowedUsd: number, healthFactor: number): DebtRowContext {
  return {
    id: `${id}:debt`,
    pool: pool(id, collateralUsd),
    debtAssetSymbol: "GHO",
    borrowedUsd,
    liquidationThresholdUsd: collateralUsd * 0.8,
    healthFactor,
    borrowApr: 5,
    accruedInterestUsd: 1,
    dailyInterestUsd: 0.1,
  }
}

// The first Spoke is shown under its own name, so its logo comes from its DEX.
const placements: Record<string, MarketPlacement> = {
  a: { spokeId: "s1", venue: "Avana Blue Chip", hub: "Ethereum Hub", dex: "Uniswap V3" },
  b: { spokeId: "s1", venue: "Avana Blue Chip", hub: "Ethereum Hub", dex: "Uniswap V3" },
  c: { spokeId: "s2", venue: "Aerodrome Slipstream", hub: "Base Hub", dex: "Aerodrome Slipstream" },
}

function renderBorrowTab() {
  const groups = groupBorrowAccountsBySpoke(
    [supply("a", 20_000, 3.1, 4_000), supply("b", 10_000, 2.11, 3_000), supply("c", 18_240, 1.74, 8_900)],
    [debt("a", 20_000, 4_000, 3.1), debt("b", 10_000, 3_000, 2.11), debt("c", 18_240, 8_900, 1.74)],
    (id) => placements[id],
  )
  return render(
    <DisplayPreferencesProvider>
      <BorrowTab groups={groups} loaded />
    </DisplayPreferencesProvider>,
  )
}

/** The element whose own text, children included, reads exactly `text`. */
const byText = (text: string) => (_: string, element: Element | null) =>
  element?.tagName === "SPAN" && element.textContent === text

describe("Portfolio 2 Borrow tab", () => {
  it("heads each Spoke with its DEX logo and a health pill named by its band", () => {
    renderBorrowTab()
    const logos = screen.getAllByTestId("portfolio2-venue-icon")
    // The riskiest Spoke (Slipstream) comes first.
    expect(logos.map((logo) => logo.getAttribute("src"))).toEqual([
      expect.stringContaining("aero"),
      expect.stringContaining("uni"),
    ])
    expect(screen.getByText(byText("Health 1.74 · Watch"))).toBeTruthy()
    expect(screen.getByText(byText("Lowest health 2.11 · Moderate"))).toBeTruthy()
  })

  it("opens an account's Credit Health and Borrowing Power cards under its row", () => {
    renderBorrowTab()
    expect(screen.queryByText("Credit Health")).toBeNull()
    expect(screen.queryByText("Borrowing Power")).toBeNull()

    const row = screen.getByRole("button", { name: "Show Credit Health for WETH / USDC" })
    expect(row.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(row)
    expect(row.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByRole("heading", { level: 4, name: "Credit Health" })).toBeTruthy()
    expect(screen.getByRole("heading", { level: 4, name: "Borrowing Power" })).toBeTruthy()
    fireEvent.click(row)
    expect(screen.queryByText("Credit Health")).toBeNull()
  })

  // P23: each Spoke's accounts in the /borrow list table: its header strip, a row per account, its actions.
  it("lists each Spoke's accounts in the /borrow table, under its header row", () => {
    renderBorrowTab()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(2)
    const cells = within(tables[0]!).getAllByRole("columnheader")
    // A header's label from sm: a phone figure's header also names its sub-line on phones (M1, P32).
    const headers = cells.map((cell) => (cell.querySelector(":scope > span.max-sm\\:hidden") ?? cell).textContent)
    // M1: the columns that fit the page's main column whole; the room to borrow sits under the collateral.
    expect(headers).toEqual(["#", "Asset", "Collateral", "Debt", "Health factor", "Quick actions"])
    // C49: a phone's one figure is picked from the column's menu, Debt first.
    expect(cells[3]!.querySelector("[data-testid=phone-figure-menu]")?.textContent).toBe("Debt")
    // No card around a Spoke's group: its title, then the table's header strip, as Earn's "My deposits".
    expect(tables[0]!.closest("section")?.className ?? "").not.toMatch(/rounded-radius-card|(^|\s)border(\s|$)/)
    // Every group starts open: all three accounts show, each in its own row with its two-line name.
    const rows = screen.getAllByTestId("portfolio2-account-row")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("WETH / USDC")
    expect(rows[0]).toHaveTextContent("Fee APR")
  })

  // DS1: every table's size through account-table.tsx: a 34px header strip at 13px, 66px rows at 15px, h-7 row
  // buttons at 13px, and 32px pair icons.
  it("draws its accounts at the shared table size", () => {
    renderBorrowTab()
    const table = screen.getAllByRole("table")[0]!
    expect(table.querySelector("thead tr")!.className).toContain("[&>th]:h-[34px]")
    for (const cell of within(table).getAllByRole("columnheader")) expect(cell.className).toContain("text-[13px]")
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(row.className).toContain("h-[66px]")
    expect(within(row).getByText("WETH / USDC").className).toContain("text-[15px]")
    // The chip (its label link and its menu icon, #23) keeps the h-7 table size.
    const borrow = within(row).getByRole("link", { name: /Borrow/ }).closest("[data-row-action]")!
    expect(borrow.className).toContain("h-7")
    expect(borrow.className).toContain("text-[13px]")
    expect(within(row).getByText("1.74").parentElement!.className).toContain("text-[15px]")
  })

  // M1: no width scrolls the table. Below sm an account keeps #, its Asset and its debt, right-aligned, the header's
  // menu switching to the collateral or health factor (C49); they come back from sm; from xl the row ends on its
  // Borrow button.
  it("fits its accounts whole at every width: on a phone, #, the asset, then the debt", () => {
    renderBorrowTab()
    const table = screen.getAllByRole("table")[0]!
    // The table drops its min width, and its columns fit the 732px main column at the page's full width.
    expect(table.className).toContain("!min-w-0")
    expect(Number.parseFloat(table.style.minWidth)).toBeLessThanOrEqual(732)
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.className)
    // The # on phones and from xl; the row button from xl.
    expect(headers[0]).toContain("sm:max-xl:hidden")
    expect(headers[0].split(/\s+/)).not.toContain("max-xl:hidden")
    expect(headers[1]).not.toMatch(/max-(sm|xl):hidden/)
    expect(headers[2]).toContain("max-sm:hidden")
    expect(headers[3]).toContain("max-sm:text-right")
    expect(headers[3]).not.toMatch(/max-(sm|xl):hidden/)
    expect(headers[4]).toContain("max-sm:hidden")
    expect(headers[5]).toContain("max-xl:hidden")
    expect(table.className).toContain("max-sm:[&_col:nth-child(3)]:hidden")
    expect(table.className).toContain("max-sm:[&_col:nth-child(5)]:hidden")
    expect(table.className).toContain("sm:max-xl:[&_col:first-child]:hidden")
    expect(table.className).toContain("max-xl:[&_col:last-child]:hidden")
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).queryByText("Health 1.74")).toBeNull()
    expect(within(row).getByText(/^GHO · .*APR$/).className).toContain("max-sm:hidden")
    expect(within(row).getByText(/ available$/)).toBeTruthy()
    // SQ24: whole dollars, as the borrow form's "Available to borrow" ($18,240 × 70% − $8,900). SW6: never cut, so a
    // column too narrow for it wraps it rather than ending "av…".
    const caption = within(row).getByText("$3,868 available")
    expect(caption.className).toContain("break-words")
    expect(caption.className).not.toContain("truncate")
  })

  it("ends each account row on Borrow, and opens Borrow and Repay with its cards", () => {
    renderBorrowTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).getByRole("link", { name: /Borrow/ }).getAttribute("href")).toContain("/actions/borrow/borrow?market=c")
    expect(within(row).queryByRole("link", { name: /Repay/ })).toBeNull()
    fireEvent.click(within(row).getByRole("button", { name: /Show Credit Health/ }))
    const actions = screen.getByTestId("portfolio2-account-actions")
    expect(within(actions).getByRole("link", { name: /Borrow/ }).getAttribute("href")).toContain("/actions/borrow/borrow?market=c")
    expect(within(actions).getByRole("link", { name: /Repay/ }).getAttribute("href")).toContain("/actions/borrow/repay?market=c")
  })

  it("folds a Spoke to its summary line from its header's chevron", () => {
    renderBorrowTab()
    const [first] = screen.getAllByRole("button", { name: "Collapse" })
    fireEvent.click(first!)
    expect(screen.getAllByTestId("portfolio2-account-row")).toHaveLength(2)
    const [expand] = screen.getAllByRole("button", { name: "Expand" })
    expect(screen.getAllByRole("button", { name: "Expand" })).toHaveLength(1)
    // Folded, the card keeps the rows' own Borrow button (never "Borrow more").
    const folded = expand!.closest("section")!
    expect(within(folded).getByRole("link", { name: "Borrow" })).toBeTruthy()
    expect(within(folded).queryByRole("link", { name: "Borrow more" })).toBeNull()
  })

  // P22: the two cards take the page's own card frame, title, figure and pill, not the current Portfolio's.
  it("draws Credit Health and Borrowing Power as the page's cards", () => {
    renderBorrowTab()
    fireEvent.click(screen.getByRole("button", { name: "Show Credit Health for WETH / USDC" }))

    const health = screen.getByRole("heading", { level: 4, name: "Credit Health" })
    const healthCard = health.closest("section")!
    expect(healthCard.className).toContain("rounded-radius-card")
    expect(healthCard.className).toContain("border-border")
    expect(healthCard.className).toContain("p-4")
    expect(health.className).toContain("text-[15px]")
    // The figure in the page's data type, the band in the groups' pill.
    expect(healthCard.querySelector(".font-data")?.textContent).toBe("1.74")
    expect(healthCard).toHaveTextContent("Watch")

    const power = screen.getByRole("heading", { level: 4, name: "Borrowing Power" })
    const powerCard = power.closest("section")!
    expect(powerCard.className).toContain("rounded-radius-card")
    expect(power.className).toContain("text-[15px]")
    expect(powerCard).toHaveTextContent("GOOD")
    expect(powerCard).toHaveTextContent("Liq. max")
  })
})

describe("GroupTitle", () => {
  it("shows the venue's first letter when no DEX logo matches", () => {
    render(<GroupTitle venue="Ethereum Hub" details={["2 loops"]} />)
    const icon = screen.getByTestId("portfolio2-venue-icon")
    expect(icon.tagName).toBe("SPAN")
    expect(icon.textContent).toBe("E")
  })
})
