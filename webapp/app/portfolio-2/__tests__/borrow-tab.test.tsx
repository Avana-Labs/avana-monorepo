import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { groupBorrowAccountsBySpoke, type MarketPlacement } from "../borrow-groups"
import { BorrowTab, borrowTabTotals } from "../tabs/borrow-tab"
import { GroupTitle } from "../tabs/group-primitives"

// The Borrow session's markets (each account's collateral risk); none unless a case sets one.
const session = vi.hoisted(() => ({ markets: null as Record<string, unknown> | null }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()),
  useBorrowSessionContextOptional: () => (session.markets ? { state: { markets: session.markets } } : null),
}))

afterEach(() => {
  cleanup()
  session.markets = null
})

function pool(id: string, collateralUsd: number) {
  return {
    id,
    name: id === "c" ? "WETH / USDC" : `${id.toUpperCase()} / USDT`,
    venue: "Uniswap v3",
    feeTier: "0.30%",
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
  it("heads each Spoke with its DEX logo alone: no pill, no fold chevron", () => {
    renderBorrowTab()
    const logos = screen.getAllByTestId("portfolio2-venue-icon")
    // The riskiest Spoke (Slipstream) comes first; each row's second line starts with its venue's logo too.
    expect(logos[0]!.getAttribute("src")).toContain("aero")
    expect(screen.queryByTestId("portfolio2-group-debt")).toBeNull()
    expect(screen.queryByText(byText("Lowest health 2.11 · Moderate"))).toBeNull()
    expect(screen.queryByRole("button", { name: "Collapse" })).toBeNull()
  })

  it("shows no No debt pill on a Spoke that owes nothing", () => {
    const groups = groupBorrowAccountsBySpoke([supply("c", 18_240, Infinity, 0)], [], (id) => placements[id])
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups} loaded />
      </DisplayPreferencesProvider>,
    )
    expect(screen.queryByTestId("health-chip")).toBeNull()
    expect(screen.getAllByRole("table").length).toBeGreaterThan(0)
  })

  // lp-row-final: Asset, Collateral and Debt; no # and no Health factor column.
  it("lists each Spoke's accounts under Asset, Collateral and Debt", () => {
    renderBorrowTab()
    const tables = screen.getAllByRole("table")
    expect(tables).toHaveLength(2)
    const headers = within(tables[0]!).getAllByRole("columnheader").map((cell) => cell.textContent)
    expect(headers).toEqual(["Asset", "Collateral", "Debt", "Quick actions"])
    // No card around a Spoke's group: its title, then the table's header strip, as Earn's "My deposits".
    expect(tables[0]!.closest("section")?.className ?? "").not.toMatch(/rounded-radius-card|(^|\s)border(\s|$)/)
    const rows = screen.getAllByTestId("portfolio2-account-row")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("WETH / USDC")
    // Fee APR moved into the card.
    expect(rows[0]).not.toHaveTextContent("Fee APY")
  })

  // Exactly two lines, never cut: the pair alone, then the venue's logo and the pool's kind.
  it("draws an account's asset in two whole lines: the pair, then the venue's logo and the pool detail", () => {
    renderBorrowTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    const asset = within(row).getByTestId("portfolio2-lp-asset")
    const lines = asset.querySelectorAll(":scope > span.min-w-0 > span")
    expect(lines).toHaveLength(2)
    expect(lines[0]!.textContent).toBe("WETH / USDC")
    expect(lines[1]!.textContent).toBe("v3 · 0.30%")
    expect(within(lines[1] as HTMLElement).getByTestId("portfolio2-venue-icon")).toBeTruthy()
    for (const line of lines) {
      // One line each: never wrapped; cut with an ellipsis only where the rail leaves too little room (22 Dec review).
      expect(line.className).toMatch(/whitespace-nowrap|truncate/)
      expect(line.className).not.toMatch(/break-words/)
    }
  })

  // The room to borrow is collateral × collateral factor − debt: $18,240 × 70% − $8,900.
  it("captions the collateral with what is left to borrow under its collateral factor", () => {
    renderBorrowTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    const caption = within(row).getByText("$3,868.00 available")
    expect(caption.className).not.toContain("truncate")
    expect(within(row).getByText("$18,240.00")).toBeTruthy()
    expect(within(row).getByText("$8,900.00")).toBeTruthy()
  })

  it("draws its accounts at the shared table size", () => {
    renderBorrowTab()
    const table = screen.getAllByRole("table")[0]!
    expect(table.querySelector("thead tr")!.className).toContain("[&>th]:h-[34px]")
    for (const cell of within(table).getAllByRole("columnheader")) expect(cell.className).toContain("text-[13px]")
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(row.className).toContain("h-[66px]")
    expect(within(row).getByText("WETH / USDC").className).toContain("text-[15px]")
    // The Borrow button (its icon, then its label) at the table chip's size.
    const borrow = within(row).getByRole("link", { name: "Borrow" })
    expect(borrow.className).toContain("h-7")
    expect(borrow.className).toContain("text-[13px]")
  })

  // One Borrow button and a chevron; the card opens under the row, from the chevron or the row's tap.
  it("ends each account row on one Borrow button and a chevron that opens its card", () => {
    renderBorrowTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).getAllByRole("link")).toHaveLength(1)
    expect(within(row).getByRole("link", { name: "Borrow" }).getAttribute("href")).toContain("/actions/borrow/borrow?market=c")
    // The account's other actions open from the "more" button beside Borrow, never as buttons in the card.
    expect(within(row).getByRole("button", { name: "Manage WETH / USDC" })).toBeTruthy()
    // No chevron in the row: it ends on Borrow and ⋯; the row itself opens its card, and the header's chevron all.
    expect(within(row).queryByTestId("portfolio2-lp-chevron")).toBeNull()
    expect(row.getAttribute("aria-label")).toBe("Show details for WETH / USDC")
    expect(row.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByTestId("portfolio2-lp-card")).toBeNull()
    fireEvent.click(row)
    expect(row.getAttribute("aria-expanded")).toBe("true")
    const card = screen.getByTestId("portfolio2-lp-card")
    // Its own card in the header strip's light grey, no tall Credit Health or Borrowing Power cards inside it.
    expect(card.className).toContain("bg-table-header")
    expect(card.className).toContain("rounded-radius-card")
    expect(screen.queryByText("Credit Health")).toBeNull()
    expect(screen.queryByText("Borrowing Power")).toBeNull()
    // The card repeats no action (C23): they are the row's button and menu, and on a phone the page's pinned bar.
    expect(within(card).queryAllByRole("link")).toHaveLength(0)
    expect(within(card).queryAllByRole("button")).toHaveLength(0)
    fireEvent.click(row)
    expect(screen.queryByTestId("portfolio2-lp-card")).toBeNull()
  })

  // $18,240 collateral, 70% collateral factor, 80% liquidation threshold, $8,900 GHO debt at 5%, 10% fee APR.
  it("fills the card: health, collateral factor, used, fee and borrow APY, the bar and the year's sentence", () => {
    renderBorrowTab()
    fireEvent.click(screen.getAllByTestId("portfolio2-account-row")[0]!)
    const card = screen.getByTestId("portfolio2-lp-card")
    const cell = (label: string) => within(card).getByText(label).closest("div")!.querySelector("dd")!
    expect(cell("Health").textContent).toBe("1.74Watch")
    expect(cell("Max LTV").textContent).toBe("70%")
    // $8,900 of the $12,768 limit: 69.7%.
    expect(cell("Used").textContent).toBe("$8,900.0069.7%")
    expect(cell("Fee APY").textContent).toBe("+10.00%")
    // The rate as the APY every page quotes (22 Dec QA): 5% APR compounds to 5.13%; the sentence stays on the APR.
    expect(cell("Borrow APY").textContent).toBe("\u22125.13%")
    // The bar runs to the 80% threshold: debt is 48.8% of the collateral, 60.99% of the scale; the tick at 70/80.
    expect((within(card).getByTestId("portfolio2-lp-bar-fill") as HTMLElement).style.width).toBe("60.99%")
    expect((within(card).getByTestId("portfolio2-lp-bar-tick") as HTMLElement).style.left).toBe("87.5%")
    expect((within(card).getByTestId("portfolio2-lp-bar-zone") as HTMLElement).style.left).toBe("87.5%")
    expect(card).toHaveTextContent("Debt 48.8% of collateral")
    expect(card).toHaveTextContent("Borrow limit 70%")
    expect(card).toHaveTextContent("Liquidation at 80%")
    // $18,240 × 10% = $1,824 earned, $8,900 × 5.13% (5% compounded, the APY shown) = $456.57 paid: net 7.50% of the collateral.
    expect(within(card).getByTestId("portfolio2-lp-summary").textContent).toBe(
      "Each year you earn $1,824.00 in fees and pay $456.57 in interest: net +7.50% on your collateral.",
    )
  })

  // $8,900 at 5% is $445 a year, $1.22 a day; the three debts ($15,900) add $795 a year, $2.18 a day.
  it("counts each debt and the total up live at the borrow APY, with today's interest under the debt as a cost", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 22, 12, 0, 0), toFake: ["Date", "requestAnimationFrame", "cancelAnimationFrame"] })
    try {
      renderBorrowTab()
      const row = screen.getAllByTestId("portfolio2-account-row")[0]!
      expect(within(row).getByText("$8,900.00")).toBeTruthy()
      expect(screen.getByText("$15,900.00")).toBeTruthy()
      const today = within(row).getByText(/today$/)
      expect(today.textContent).toMatch(/^\+\$\d\.\d{2} today$/)
      expect(today.querySelector("span")!.className).toContain("text-orange-600")
      act(() => {
        vi.setSystemTime(new Date(2026, 11, 23, 12, 0, 0))
        vi.advanceTimersByTime(100)
      })
      expect(within(row).getByText("$8,901.22")).toBeTruthy()
      expect(screen.getByText("$15,902.18")).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it("greys an account's quoted borrow APY and drops the interest from its sentence when it owes nothing", () => {
    const groups = groupBorrowAccountsBySpoke([supply("c", 18_240, Infinity, 0)], [], (id) => placements[id])
    groups[0]!.accounts[0]!.quoteBorrowAprPct = 4.85
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups} loaded />
      </DisplayPreferencesProvider>,
    )
    fireEvent.click(screen.getAllByTestId("portfolio2-account-row")[0]!)
    const card = screen.getByTestId("portfolio2-lp-card")
    const borrowApr = within(card).getByText("Borrow APY").closest("div")!.querySelector("dd")!
    expect(borrowApr.textContent).toBe("4.97%")
    expect(borrowApr.querySelector("span")!.className).toContain("text-muted-foreground")
    expect(within(card).getByText("Health").closest("div")!.textContent).toContain("Safe")
    expect(within(card).getByTestId("portfolio2-lp-summary").textContent).toBe(
      "Each year you earn $1,824.00 in fees, with no interest to pay.",
    )
    expect(within(card).queryByRole("link", { name: "Repay" })).toBeNull()
  })

  // QA 23 Dec: WETH/USDT's card read "Borrow APY −6.33%", the base 5.02% and the 1.30% premium together, beside the
  // review's 5.02% and "Risk premium +1.30%". The card shows the base APY, then the green "+X%", as the Loop tab's card.
  it("shows the card's Borrow APY as the base rate with the market's green risk premium", () => {
    // A 30% collateral risk: the 5% APR is the base 3.85% × 1.3, so APY(3.85%) = 3.92% and the premium 5.13 − 3.92.
    session.markets = { c: { listPremiumBps: 3_000, display: {} } }
    renderBorrowTab()
    fireEvent.click(screen.getAllByTestId("portfolio2-account-row")[0]!)
    const card = screen.getByTestId("portfolio2-lp-card")
    const rate = within(card).getByText("Borrow APY").closest("div")!.querySelector("dd")!
    expect(rate.textContent).toBe("\u22123.92%+1.21%")
    expect(within(rate).getByTestId("risk-premium-label").className).toContain("text-success")
    expect(rate).not.toHaveTextContent("5.13%")
  })

  it("shows a quoted borrow APY without debt as the base rate with its green premium", () => {
    session.markets = { c: { listPremiumBps: 3_000, display: {} } }
    const groups = groupBorrowAccountsBySpoke([supply("c", 18_240, Infinity, 0)], [], (id) => placements[id])
    groups[0]!.accounts[0]!.quoteBorrowAprPct = 5
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups} loaded />
      </DisplayPreferencesProvider>,
    )
    fireEvent.click(screen.getAllByTestId("portfolio2-account-row")[0]!)
    const rate = within(screen.getByTestId("portfolio2-lp-card")).getByText("Borrow APY").closest("div")!.querySelector("dd")!
    expect(rate.textContent).toBe("3.92%+1.21%")
    expect(rate.querySelector("span")!.className).toContain("text-muted-foreground")
  })
})

// Review 22 Dec: "Total debt $125,000" and Health 1.80 beside rows that owed nothing were the Loop tab's loop.
describe("borrowTabTotals", () => {
  const groups = () => groupBorrowAccountsBySpoke([supply("c", 18_240, Infinity, 0)], [], (id) => placements[id])

  it("counts the Borrow accounts only: no debt and no health factor without a Borrow loan", () => {
    const totals = borrowTabTotals(groups())
    expect(totals.borrowedUsd).toBe(0)
    expect(totals.lowestHealthFactor).toBeNull()
    expect(totals.collateralUsd).toBe(18_240)
  })

  it("shows no second line under Total debt (Josue, 22 Dec)", () => {
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups()} loaded />
      </DisplayPreferencesProvider>,
    )
    expect(screen.queryByTestId("tab-stat-caption")).toBeNull()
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
