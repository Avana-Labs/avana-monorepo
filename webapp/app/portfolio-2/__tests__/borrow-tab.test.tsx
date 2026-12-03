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
    const headers = within(tables[0]!).getAllByRole("columnheader").map((cell) => cell.textContent)
    expect(headers).toEqual(["#", "Asset", "Collateral", "Debt", "Health factor", "Available to borrow", "Quick actions"])
    // Every group starts open: all three accounts show, each in its own row with its two-line name.
    const rows = screen.getAllByTestId("portfolio2-account-row")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("WETH / USDC")
    expect(rows[0]).toHaveTextContent("Fee APR")
  })

  it("ends each account row on Borrow and Repay", () => {
    renderBorrowTab()
    const row = screen.getAllByTestId("portfolio2-account-row")[0]!
    expect(within(row).getByRole("link", { name: /Borrow/ }).getAttribute("href")).toContain("/actions/borrow/borrow?market=c")
    expect(within(row).getByRole("link", { name: /Repay/ }).getAttribute("href")).toContain("/actions/borrow/repay?market=c")
  })

  it("folds a Spoke to its summary line from its header's chevron", () => {
    renderBorrowTab()
    const [first] = screen.getAllByRole("button", { name: "Collapse" })
    fireEvent.click(first!)
    expect(screen.getAllByTestId("portfolio2-account-row")).toHaveLength(2)
    expect(screen.getAllByRole("button", { name: "Expand" })).toHaveLength(1)
    expect(screen.getByRole("link", { name: "Borrow more" })).toBeTruthy()
  })

  // P22: the two cards take the page's own card frame, title, figure and pill, not the current Portfolio's.
  it("draws Credit Health and Borrowing Power as the page's cards", () => {
    renderBorrowTab()
    fireEvent.click(screen.getByRole("button", { name: "Show Credit Health for WETH / USDC" }))

    const health = screen.getByRole("heading", { level: 4, name: "Credit Health" })
    const healthCard = health.closest("section")!
    expect(healthCard.className).toContain("rounded-radius-lg")
    expect(healthCard.className).toContain("border-border")
    expect(healthCard.className).toContain("p-4")
    expect(health.className).toContain("text-[15px]")
    // The figure in the page's data type, the band in the groups' pill.
    expect(healthCard.querySelector(".font-data")?.textContent).toBe("1.74")
    expect(healthCard).toHaveTextContent("Watch")

    const power = screen.getByRole("heading", { level: 4, name: "Borrowing Power" })
    const powerCard = power.closest("section")!
    expect(powerCard.className).toContain("rounded-radius-lg")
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
