import { cleanup, render, screen, within } from "@testing-library/react"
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

// P1b: on desktop the whole rail is one sticky column under the header, capped to the screen and scrolling as one.
describe("Portfolio 2's rail", () => {
  it("is one sticky column on desktop, capped to the screen and the one area that scrolls", () => {
    render(<PortfolioRail />)
    const column = screen.getByTestId("portfolio2-rail")
    const classes = column.className.split(/\s+/)
    expect(classes).toEqual(
      expect.arrayContaining([
        "lg:sticky",
        "lg:top-[88px]",
        "lg:max-h-[calc(100dvh-136px)]",
        "lg:overflow-y-auto",
        "lg:overscroll-contain",
      ]),
    )
    // Both cards sit in it at full height: neither is handed a scroll or height of its own.
    expect(within(column).getByText("Hot markets")).toBeInTheDocument()
    expect(within(column).getByText("Activity")).toBeInTheDocument()
    expect(rail.activityProps).toEqual({})
    // The switch link sits under the sticky part, outside its capped box.
    expect(within(column).queryByText("Back")).toBeNull()
    expect(screen.getByText("Back")).toBeInTheDocument()
  })

  it("sticks nowhere on phones and narrow tablets, where the rail stacks", () => {
    render(<PortfolioRail />)
    const classes = screen.getByTestId("portfolio2-rail").className.split(/\s+/)
    // Every placement and scroll class waits for the desktop layout.
    expect(classes.filter((name) => /^(sticky|fixed|top-|max-h-|overflow-|overscroll-)/.test(name))).toEqual([])
  })

  it("lists Activity's rows at full height with the pager as its last row, nothing scrolling inside", () => {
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
    expect(container.querySelector('[class*="overflow-y-auto"]')).toBeNull()
    expect(container.querySelectorAll("tbody tr")).toHaveLength(6)
    const pager = within(container).getByRole("navigation", { name: "Activity pages" })
    expect(pager.parentElement?.lastElementChild).toBe(pager)
    expect(pager.previousElementSibling?.querySelector("table")).not.toBeNull()
  })
})
