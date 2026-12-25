import { render, cleanup, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { BorrowableAssetsPanel, drawCapUsePct } from "../borrowable-assets-table"
import type { BorrowableAsset } from "@/app/lib/data/borrow-domain"

const wbtc: BorrowableAsset = {
  id: "uni-v3-bluechip:wbtc",
  spokeId: "0x00000000000000000000000000000000000000b1",
  symbol: "WBTC",
  name: "Wrapped Bitcoin",
  subtitle: "BTC",
  borrowApr: 3.4,
  totalBorrowedUsd: 9_600_000,
  utilization: 62,
  availableUsd: 4_200_000,
  hasWalletBalance: false,
  visual: { symbol: "WBTC", shortLabel: "W", bgClass: "bg-amber-100", textClass: "text-amber-700" },
  trendUp: true,
  category: "btc",
}

describe("BorrowableAssetsPanel loan variant", () => {
  afterEach(() => {
    cleanup()
  })

  it("labels TOTAL BORROWS and LIQUIDITY as USD, never as a token quantity", () => {
    const { container, getAllByText } = render(asViewer(<BorrowableAssetsPanel rows={[wbtc]} onBorrow={vi.fn()} />))

    // USD figures render as currency, not as a bare number with a token symbol.
    expect(getAllByText("$9.60M").length).toBeGreaterThan(0)
    expect(getAllByText("$4.20M").length).toBeGreaterThan(0)

    // No cell mixes a USD magnitude with a token symbol (e.g. "9.6M WBTC").
    expect(container.textContent).not.toMatch(/9\.6M\s+WBTC/)
    expect(container.textContent).not.toMatch(/4\.2M\s+WBTC/)

    const capacityHeading = [...container.querySelectorAll("thead th button")].find((button) =>
      button.textContent?.includes("Utilization"),
    )
    expect(capacityHeading).toBeDefined()
    // Shared SortHeaderButton: sentence case like the Loop header strip, never wraps.
    expect(capacityHeading).toHaveClass("whitespace-nowrap")
    expect(capacityHeading).not.toHaveClass("!uppercase")

    const borrowableRow = container.querySelector("tbody tr")
    expect(borrowableRow).not.toBeNull()
    const cells = within(borrowableRow as HTMLElement).getAllByRole("cell")
    expect(cells[4]).toHaveTextContent("$9.60M")
    expect(within(cells[4]).queryByRole("img")).not.toBeInTheDocument()
    // The Spoke's own draw cap use: $9.6M of $9.6M + $4.2M is 69.6%, not the Hub's 62% the row carries.
    expect(within(cells[5]).getByRole("img", { name: "Utilization 70%" })).toBeInTheDocument()
  })

  // "$10.0M Credit line · 1.26M GHO borrowed · 44%" read the Hub's utilization beside the
  // Spoke's own line; its asset page said 12.6%. The ring is borrowed ÷ the draw cap its caption names.
  it("shows the Spoke's draw cap use, never the Hub-wide utilization", () => {
    const gho: BorrowableAsset = { ...wbtc, id: "v4-stable:gho", symbol: "GHO", name: "GHO", totalBorrowedUsd: 1_260_000, availableUsd: 8_740_000, utilization: 44 }
    expect(drawCapUsePct(gho)).toBeCloseTo(12.6, 5)
    const { getAllByRole, queryAllByRole } = render(<BorrowableAssetsPanel rows={[gho]} onBorrow={vi.fn()} />)
    expect(getAllByRole("img", { name: "Utilization 13%" }).length).toBeGreaterThan(0)
    expect(queryAllByRole("img", { name: "Utilization 44%" })).toHaveLength(0)
    // A row with no line yet keeps the figure it carries.
    expect(drawCapUsePct({ totalBorrowedUsd: 0, availableUsd: 0, utilization: 7 })).toBe(7)
  })
})
