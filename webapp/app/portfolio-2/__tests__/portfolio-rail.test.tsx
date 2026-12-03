import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"

const rail = vi.hoisted(() => ({ activityClassName: "" as string | undefined }))

vi.mock("@/app/components/hot-markets/hot-markets-card", () => ({ HotMarketsCard: () => <section>Hot markets</section> }))
vi.mock("../activity-rail", () => ({
  ActivityRail: ({ className }: { className?: string }) => {
    rail.activityClassName = className
    return <section>Activity</section>
  },
}))
vi.mock("../portfolio-switch-link", () => ({ PortfolioSwitchLink: () => <a href="/dashboard">Back</a> }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/portfolio-2",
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

// P1b: the rail stays under the header on desktop like v4's, never taller than the screen, its pager always shown.
describe("Portfolio 2's rail", () => {
  it("sticks below the header on desktop, capped to the screen, and sticks nowhere narrower", () => {
    render(<PortfolioRail />)
    const sticky = screen.getByTestId("portfolio2-rail").className.split(/\s+/)
    expect(sticky).toEqual(
      expect.arrayContaining(["lg:sticky", "lg:top-[88px]", "lg:flex", "lg:flex-col", "lg:max-h-[calc(100dvh-136px)]"]),
    )
    // Every placement class waits for the desktop layout: phones and narrow tablets stack the rail and scroll it.
    expect(sticky.filter((name) => /^(sticky|fixed|top-|max-h-)/.test(name))).toEqual([])
    // Hot markets keeps its height; Activity takes the rest and may shrink.
    expect(screen.getByText("Hot markets").parentElement?.className).toContain("lg:shrink-0")
    expect(rail.activityClassName).toBe("lg:min-h-0 lg:flex-1")
    // The switch link sits under the sticky part, outside its capped box.
    expect(within(screen.getByTestId("portfolio2-rail")).queryByText("Back")).toBeNull()
  })

  it("scrolls Activity's rows inside the card and keeps the pager at its foot", () => {
    const rows: PortfolioActivityRow[] = Array.from({ length: 9 }, (_, index) => ({
      id: `sim-${index}`,
      txHash: `sim-${index}`,
      at: new Date(Date.UTC(2026, 5, 19, 12, 0, 59 - index)).toISOString(),
      product: "lend",
      kind: "supply",
      status: "confirmed",
      amountUsd: 1_000,
      primaryLabel: `Row ${index}`,
      secondaryLabel: "Lend",
    }))
    const { container } = render(
      <DisplayPreferencesProvider>
        <RecentActivity rows={rows} pageSize={6} />
      </DisplayPreferencesProvider>,
    )
    const scroller = within(container).getByTestId("activity-table-rows")
    expect(scroller.className).toContain("overflow-y-auto")
    expect(scroller.className).toContain("flex-1")
    const pager = within(container).getByRole("navigation", { name: "Activity pages" })
    // The pager is no row: it follows the scrolling rows, and does not shrink.
    expect(scroller.contains(pager)).toBe(false)
    expect(scroller.nextElementSibling).toBe(pager)
    expect(pager.className).toContain("shrink-0")
    expect(scroller.parentElement?.className).toContain("flex-col")
  })
})
