import { fireEvent, render, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { RecentActivity } from "@/app/dashboard/recent-activity"
import type { PortfolioActivityRow } from "@/app/lib/data/providers/portfolio"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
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

function rows(count: number): PortfolioActivityRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `sim-${index}`,
    txHash: `sim-${index}`,
    at: new Date(Date.UTC(2026, 5, 19, 12, 0, 59 - index)).toISOString(),
    product: "lend",
    kind: "supply",
    status: "confirmed",
    amountUsd: 1_000,
    primaryLabel: `Row ${index}`,
    secondaryLabel: "0.4 ETH",
  }))
}

function renderFeed(count: number, pageSize?: number) {
  const { container } = render(
    <DisplayPreferencesProvider>
      <RecentActivity rows={rows(count)} pageSize={pageSize} />
    </DisplayPreferencesProvider>,
  )
  return within(container)
}

// Josue (2 Dec 2026), P13: Portfolio 2's Activity rail gets v4's footer, "1–6 of N" beside numbered pages.
describe("Activity feed pager", () => {
  it("keeps the current Portfolio's feed as it was: ten rows, then Show more, no pager", () => {
    const view = renderFeed(14)
    expect(view.getByText("Row 9")).toBeInTheDocument()
    expect(view.queryByText("Row 10")).toBeNull()
    expect(view.getByRole("button", { name: "Show more" })).toBeInTheDocument()
    expect(view.queryByTestId("table-pager-range")).toBeNull()
    expect(view.queryByRole("navigation")).toBeNull()
  })

  it("pages the rail six rows at a time with the shown range beside numbered pages", () => {
    const view = renderFeed(14, 6)
    const pager = view.getByRole("navigation", { name: "Activity pages" })
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("1–6 of 14")
    expect(within(pager).getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page")
    expect(within(pager).getByRole("button", { name: "3" })).toBeInTheDocument()
    expect(view.queryByText("Show more")).toBeNull()

    fireEvent.click(within(pager).getByRole("button", { name: "2" }))
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("7–12 of 14")
    expect(view.getByText("Row 6")).toBeInTheDocument()
    expect(view.queryByText("Row 0")).toBeNull()

    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }))
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("13–14 of 14")
  })

  it("shows the range without page buttons when one page holds every row", () => {
    const view = renderFeed(3, 6)
    expect(view.getByTestId("table-pager-range")).toHaveTextContent("1–3 of 3")
    expect(view.queryByRole("button", { name: "Next page" })).toBeNull()
  })
})
