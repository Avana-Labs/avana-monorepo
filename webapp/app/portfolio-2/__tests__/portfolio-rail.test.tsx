import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"

const rail = vi.hoisted(() => ({ activityProps: null as Record<string, unknown> | null }))

vi.mock("@/app/components/hot-markets/hot-markets-card", () => ({ HotMarketsCard: () => <section>Hot markets</section> }))
vi.mock("../activity-rail", () => ({
  ActivityRail: (props: Record<string, unknown>) => {
    rail.activityProps = props
    return <section>Activity</section>
  },
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/portfolio",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => true,
}))
vi.mock("@/app/lib/activity/receipt-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/activity/receipt-links")>()),
  useActiveChainExplorerBase: () => null,
}))

import { PortfolioRail } from "../portfolio-rail"

afterEach(cleanup)

// P30: on desktop the rail always sits 88px down under the header, capped to the screen and scrolling inside itself.
describe("Portfolio 2's rail", () => {
  it("sticks 88px down on desktop, capped above the footer, scrolling inside itself, with no offset of its own", () => {
    render(<PortfolioRail />)
    const column = screen.getByTestId("portfolio2-rail")
    const classes = column.className.split(/\s+/)
    expect(classes).toEqual(
      expect.arrayContaining(["lg:sticky", "lg:top-[88px]", "lg:max-h-[calc(100vh-136px)]", "lg:overflow-y-auto"]),
    )
    // One fixed top: no bottom inset, bottom margin or offset that could leave the rail anywhere but 88px down.
    expect(classes.filter((name) => /(bottom-|:m[by]?-|var\(--rail)/.test(name))).toEqual([])
    const aside = screen.getByRole("complementary")
    expect(aside.style.cssText).toBe("")
    expect(aside.children).toHaveLength(1)
    // Both cards sit in it at full height: neither is handed a scroll or height of its own.
    expect(within(column).getByText("Hot markets")).toBeInTheDocument()
    expect(within(column).getByText("Activity")).toBeInTheDocument()
    expect(rail.activityProps).toEqual({})
    // P14 retired the switch link; the rail holds only the two cards.
    expect(aside.querySelector('[data-testid="portfolio-switch-link"]')).toBeNull()
  })

  // M4: below lg the page reads the hero, the tabs, then the rail, then Learn; from lg the rail spans
  // both rows on the right, so Learn stays under the tabs.
  it("comes before Learn on phones, and spans both desktop rows", () => {
    const source = readFileSync(resolve(__dirname, "../portfolio-2-client.tsx"), "utf8")
    const order = ["<PortfolioGreeting", "<PortfolioHero", "<UnderlineTabStrip", "<PortfolioRail", "<LearnSection"].map(
      (tag) => source.indexOf(tag),
    )
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(source).toContain('<PortfolioRail className="lg:col-start-2 lg:row-span-2 lg:row-start-1" />')
    expect(source).toContain('<div className="min-w-0 lg:col-start-1 lg:row-start-2">')

    render(<PortfolioRail className="lg:row-span-2" />)
    expect(screen.getByRole("complementary").className).toContain("lg:row-span-2")
  })

  it("sticks nowhere on phones and narrow tablets, where the rail stacks", () => {
    render(<PortfolioRail />)
    const classes = screen.getByTestId("portfolio2-rail").className.split(/\s+/)
    // Every placement, size and scroll class waits for the desktop layout.
    expect(classes.filter((name) => /^(sticky|fixed|top-|bottom-|max-h-|overflow-|overscroll-)/.test(name))).toEqual([])
  })

  // V27: flat rows, nothing scrolling inside. V32: each row opens on its token's icon, as the account panel does. UX6: six
  // rows a page under the detail pages' transaction table pager (‹, the page, ›), so the rail never grows endlessly.
  it("lists Activity six rows a page, each on its token's icon, under the transaction table's pager", () => {
    const rows: PortfolioActivityRow[] = Array.from({ length: 9 }, (_, index) => ({
      id: `sim-${index}`,
      txHash: `sim-${index}`,
      at: new Date(Date.UTC(2026, 5, 19, 12, 0, 59 - index)).toISOString(),
      product: "lend",
      kind: "supply",
      status: "confirmed",
      amountUsd: 1_000,
      primaryLabel: "USDC",
      secondaryLabel: "Lend",
      marketId: "usdc",
    }))
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={rows} pageSize={6} pager="plain" />
      </DisplayPreferencesProvider>,
    )
    const view = within(container)
    expect(container.querySelector('[class*="overflow-y-auto"]')).toBeNull()
    const shown = view.getAllByTestId("activity-rail-row")
    expect(shown).toHaveLength(6)
    expect(shown[0]!.querySelector("[data-rail-action-icon]")).toBeNull()
    expect(shown[0]!.querySelector("img")?.getAttribute("alt") ?? "").toMatch(/USDC/i)
    expect(shown[0]!).toHaveTextContent("Deposit USDC")

    const pager = view.getByRole("navigation", { name: "Activity pages" })
    expect(within(pager).queryByTestId("table-pager-range")).toBeNull()
    expect(within(pager).getByText("1")).toHaveAttribute("aria-current", "page")
    expect(within(pager).getByRole("button", { name: "Previous page" })).toBeDisabled()
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }))
    expect(view.getAllByTestId("activity-rail-row")).toHaveLength(3)
    expect(within(pager).getByText("2")).toHaveAttribute("aria-current", "page")
    expect(within(pager).getByRole("button", { name: "Next page" })).toBeDisabled()
  })

  // Josue, 24 Dec: Recent activities, with More and an arrow opening the full Activity page. The rail still pages six rows.
  it("pages Recent activities, with More and its arrow opening the full page", () => {
    const rail = readFileSync(resolve(__dirname, "../activity-rail.tsx"), "utf8")
    expect(rail).toContain("pageSize={RAIL_PAGE_ROWS}")
    expect(rail).toContain('pager="plain"')
    expect(rail).not.toContain("maxRows")
    expect(rail).toContain('href="/activity"')
    expect(rail).toContain('{t("Recent activities")}')
    expect(rail).toContain('{t("More")}')
    expect(rail).toContain("<ArrowRightLong")
    expect(rail).not.toContain("MoreHorizontal")
    const config = readFileSync(resolve(__dirname, "../../../next.config.mjs"), "utf8")
    expect(config).not.toContain('{ source: "/activity", destination: "/portfolio"')
  })

  // M4: a row fits a phone's width. The title gives way (it truncates); the amount keeps its own width, so an older
  // row's token amount ("0.9708 WBTC") is never cut.
  it("fits each Activity row to a phone's width without cutting its amount", () => {
    const row: PortfolioActivityRow = {
      id: "old-supply",
      txHash: "old-supply",
      at: "2026-06-19T12:00:00.000Z",
      product: "lend",
      kind: "supply",
      status: "confirmed",
      primaryLabel: "Supply",
      secondaryLabel: "Lend",
      tokenAmountLabel: "0.9708 WBTC",
    }
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={[row]} maxRows={6} />
      </DisplayPreferencesProvider>,
    )
    const shown = within(container).getByTestId("activity-rail-row")
    expect(shown.className).toContain("grid-cols-[32px_minmax(0,1fr)_auto]")
    const amount = within(shown).getByText("0.9708 WBTC")
    expect(amount.className).not.toContain("truncate")
    expect(shown.querySelector(".truncate")).not.toBeNull()
  })
})
