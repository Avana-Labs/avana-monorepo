import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"
import { groupBorrowAccountsBySpoke, type MarketPlacement } from "../borrow-groups"
import { BorrowTab, borrowTabTotals } from "../tabs/borrow-tab"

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

describe("Portfolio 2 Borrow tab", () => {

  // The room to borrow is collateral × collateral factor − debt: $18,240 × 70% − $8,900.
  it("shows what is left to borrow under its collateral factor in its own column", () => {
    renderBorrowTab()
    const table = screen.getAllByTestId("portfolio2-lp-table")[0]!
    const headers = within(table).getAllByRole("columnheader").map((cell) => cell.textContent)
    expect(headers.slice(0, 4)).toEqual(["Asset", "Collateral", "Available", "Debt"])
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    // Each figure whole, its cents in grey.
    for (const text of ["$18,240.00", "$3,868.00", "$8,900.00"]) expect(row.querySelector(`[data-full="${text}"]`)).toBeTruthy()
  })

  // $18,240 collateral, 70% collateral factor, 80% liquidation threshold, $8,900 GHO debt at 5%, 10% fee APR.
  it("fills the card: health, collateral factor, used, fee and borrow APY, the bar and the year's sentence", () => {
    renderBorrowTab()
    fireEvent.click(screen.getAllByTestId("portfolio2-account-row")[0]!)
    const card = screen.getByTestId("portfolio2-lp-card")
    const cell = (label: string) => within(card).getByText(label).closest("div")!.querySelector("dd")!
    expect(cell("Health").textContent).toBe("1.74Moderate")
    expect(cell("Max LTV").textContent).toBe("70%")
    // $8,900 of the $12,768 limit: 69.7%.
    expect(cell("Used").textContent).toBe("$8,900.0069.7%")
    expect(cell("Fee APY").textContent).toBe("+10.00%")
    // The rate as the APY every page quotes: 5% APR compounds to 5.13%; the sentence stays on the APR.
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
      expect(row.querySelector('[data-full="$8,900.00"]')).toBeTruthy()
      expect(screen.getByText("$15,900.00")).toBeTruthy()
      const today = row.querySelector(".text-orange-600")!
      expect(today.textContent).toMatch(/^\+\$\d\.\d{2}$/)
      expect(row.textContent).not.toContain("today")
      act(() => {
        vi.setSystemTime(new Date(2026, 11, 23, 12, 0, 0))
        vi.advanceTimersByTime(100)
      })
      expect(row.querySelector('[data-full="$8,901.22"]')).toBeTruthy()
      expect(screen.getByText("$15,902.18")).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows no today line under a debt just borrowed, before it has accrued half a cent", () => {
    const fresh = { ...debt("c", 18_240, 8_900, 1.74), accruedInterestUsd: 0 }
    const groups = groupBorrowAccountsBySpoke([supply("c", 18_240, 1.74, 8_900)], [fresh], (id) => placements[id])
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups} loaded />
      </DisplayPreferencesProvider>,
    )
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(row.querySelector('[data-full="$8,900.00"]')).toBeTruthy()
    expect(row.querySelector(".text-orange-600")).toBeNull()
    expect(row.textContent).not.toContain("+$0.00")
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

  // WETH/USDT's card read "Borrow APY −6.33%", the base 5.02% and the 1.30% premium together, beside the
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
})

// "Total debt $125,000" and Health 1.80 beside rows that owed nothing were the Loop tab's loop.
describe("borrowTabTotals", () => {
  const groups = () => groupBorrowAccountsBySpoke([supply("c", 18_240, Infinity, 0)], [], (id) => placements[id])

  it("counts the Borrow accounts only: no debt and no health factor without a Borrow loan", () => {
    const totals = borrowTabTotals(groups())
    expect(totals.borrowedUsd).toBe(0)
    expect(totals.lowestHealthFactor).toBeNull()
    expect(totals.collateralUsd).toBe(18_240)
  })
})

describe("Borrow tab beside loop debt", () => {
  const groups = () => groupBorrowAccountsBySpoke([supply("c", 18_240, Infinity, 0)], [], (id) => placements[id])

  it("says the header's other debt is in loops, and opens the Loop tab", () => {
    const onOpenLoops = vi.fn()
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups()} loaded loopDebtUsd={125_000} onOpenLoops={onOpenLoops} />
      </DisplayPreferencesProvider>,
    )
    const note = screen.getByTestId("portfolio2-borrow-loop-debt")
    expect(note).toHaveTextContent("Debt inside a Leverage position is repaid from Leverage.")
    fireEvent.click(within(note).getByRole("button", { name: "Go to Leverage" }))
    expect(onOpenLoops).toHaveBeenCalledOnce()
  })

  it("says nothing when no loop holds debt", () => {
    render(
      <DisplayPreferencesProvider>
        <BorrowTab groups={groups()} loaded />
      </DisplayPreferencesProvider>,
    )
    expect(screen.queryByTestId("portfolio2-borrow-loop-debt")).toBeNull()
  })
})
