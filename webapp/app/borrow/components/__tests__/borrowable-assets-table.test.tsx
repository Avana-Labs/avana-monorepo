import { render, cleanup, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { BorrowableAssetsPanel, drawCapUsePct } from "../borrowable-assets-table"
import type { BorrowableAsset } from "@/app/lib/data/borrow-domain"
import { ActionIcon } from "@/app/components/action-icon"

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

  // Josue (22 Dec 2026): "$10.0M Credit line · 1.26M GHO borrowed · 44%" read the Hub's utilization beside the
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

  // M1 (3 Dec 2026): phones keep the asset and its borrow APR, with what is still available under it.
  // C41 (7 Dec 2026): a phone row is # · asset · one figure its header's menu picks, Total Borrows first.
  it("shows one phone figure a header menu picks, keeps #, and hides the other columns", () => {
    const { container } = render(asViewer(<BorrowableAssetsPanel rows={[wbtc]} onBorrow={vi.fn()} />))
    const cells = [...container.querySelectorAll("tbody tr:first-child td")]
    const headers = [...container.querySelectorAll("thead th")]
    const classesOf = (element: Element | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/)

    expect(classesOf(cells[3])).toContain("max-sm:text-right")
    const phone = () => cells[3]?.querySelector("[data-testid=phone-figure-value]")
    expect(phone()).toHaveClass("sm:hidden")
    const menu = headers[3]!.querySelector("[data-testid=phone-figure-menu]")!
    openPickerMenu(menu)
    expect(pickerMenuLabels()).toEqual([
      "Total Borrows",
      "Borrow APY",
      "Available",
      "Utilization",
    ])
    pickFromMenu(menu, "Available")
    expect(phone()).toHaveTextContent("$4.20M")
    pickFromMenu(menu, "Borrow APY")
    // The 3.40% APR quoted as its APY, as Loop quotes a borrow cost.
    expect(phone()).toHaveTextContent("3.46%")

    const hiddenBelow = [null, null, "max-xl:hidden", null, "max-lg:hidden", "max-lg:hidden", "max-sm:hidden", "max-md:hidden"]
    hiddenBelow.forEach((hidden, index) => {
      for (const cell of [cells[index], headers[index]]) {
        if (hidden) expect(classesOf(cell)).toContain(hidden)
        else expect(classesOf(cell).some((name) => name.endsWith(":hidden"))).toBe(false)
      }
    })
  })

  // Josue (22 Dec 2026): a guest's table has no Wallet balance column; the rest share its room.
  it("drops the Wallet balance column for a guest, header and cells", () => {
    const { container } = render(<BorrowableAssetsPanel rows={[wbtc]} onBorrow={vi.fn()} />)
    expect(container.querySelector("thead")!.textContent).not.toContain("Wallet balance")
    const connected = render(asViewer(<BorrowableAssetsPanel rows={[wbtc]} onBorrow={vi.fn()} />)).container
    expect(connected.querySelector("thead")!.textContent).toContain("Wallet balance")
    expect(container.querySelectorAll("thead th").length).toBe(connected.querySelectorAll("thead th").length - 1)
    expect(container.querySelectorAll("tbody tr:first-child td").length).toBe(
      connected.querySelectorAll("tbody tr:first-child td").length - 1,
    )
  })

  it("renders capacity filled as the rounded utilization gauge with the Borrow row action", () => {
    // $9.6M of a $9.6M + $4.2M = $13.8M draw cap: 69.565…%, drawn as a whole percent.
    const raw: BorrowableAsset = { ...wbtc, utilization: 69.68000215736105 }
    const { getAllByRole, queryAllByRole } = render(<BorrowableAssetsPanel rows={[raw]} onBorrow={vi.fn()} />)

    expect(getAllByRole("img", { name: "Utilization 70%" }).length).toBeGreaterThan(0)
    expect(queryAllByRole("button", { name: "Deposit" })).toHaveLength(0)
    expect(getAllByRole("button", { name: "Borrow" }).length).toBeGreaterThan(0)
  })

  // The list tables' row buttons read as one split button: the action's icon, then its label.
  it("ends the row on Borrow, its borrow icon first, named Borrow alone", () => {
    const { getByRole } = render(<BorrowableAssetsPanel rows={[wbtc]} onBorrow={vi.fn()} />)
    const button = getByRole("button", { name: "Borrow" })
    expect(button.textContent).toBe("Borrow")
    expect(button.querySelector("[data-row-action]")?.firstElementChild?.tagName.toLowerCase()).toBe("svg")
    const borrow = render(<ActionIcon label="borrow" className="size-3.5 shrink-0" />).container.innerHTML
    expect(button.querySelector("svg")?.outerHTML).toBe(borrow)
  })
})
