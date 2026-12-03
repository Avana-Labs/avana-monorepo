import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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
import { railStickyInsets } from "../use-sticky-rail"

afterEach(cleanup)

/** Gives a jsdom element a drawn top and a height (jsdom lays nothing out). */
function drawAt(element: HTMLElement, top: number, height: number) {
  element.getBoundingClientRect = () => ({ top, height }) as DOMRect
  Object.defineProperty(element, "offsetHeight", { configurable: true, value: height })
  Object.defineProperty(element, "clientHeight", { configurable: true, value: height })
}

// P30: on desktop the rail is one column at its full height that sticks like X's sidebar, nothing scrolling inside.
describe("Portfolio 2's rail", () => {
  it("is one sticky column on desktop at its full height, with no cap and nothing scrolling inside", () => {
    render(<PortfolioRail />)
    const column = screen.getByTestId("portfolio2-rail")
    const classes = column.className.split(/\s+/)
    expect(classes).toEqual(
      expect.arrayContaining([
        "lg:sticky",
        // Until measured, and on the server, it sticks 88px from the top as before.
        "lg:top-[var(--rail-top,88px)]",
        "lg:bottom-[var(--rail-bottom,auto)]",
      ]),
    )
    // No cap, no inner scroll, and no margin of its own: a sticky box's margins narrow the room it may move in.
    expect(classes.filter((name) => /(max-h-|overflow-|overscroll-|:m[tby]?-)/.test(name))).toEqual([])
    // Its place in the column is a spacer above it, given back by a trailer under it, in a flex column (no collapse).
    const aside = screen.getByRole("complementary")
    expect(aside.className.split(/\s+/)).toEqual(expect.arrayContaining(["lg:flex", "lg:flex-col"]))
    expect(screen.getByTestId("portfolio2-rail-spacer").className).toContain("lg:h-[var(--rail-offset,0px)]")
    expect(column.nextElementSibling?.className).toContain("lg:mt-[calc(var(--rail-offset,0px)*-1)]")
    // Both cards sit in it at full height: neither is handed a scroll or height of its own.
    expect(within(column).getByText("Hot markets")).toBeInTheDocument()
    expect(within(column).getByText("Activity")).toBeInTheDocument()
    expect(rail.activityProps).toEqual({})
    // P14 retired the switch link; the rail holds only the two cards.
    expect(aside.querySelector('[data-testid="portfolio-switch-link"]')).toBeNull()
  })

  it("sticks a rail that fits under the header, and a taller one once its bottom is 48px above the screen's", () => {
    // 1440x900: a 700px rail fits between the header's 88px and the footer's 48px.
    expect(railStickyInsets(900, 700)).toEqual({ top: 88, bottom: 112 })
    expect(railStickyInsets(900, 764)).toEqual({ top: 88, bottom: 48 })
    // A 1100px rail: its top sticks 248px above the screen, its bottom at 852px; scrolled back up, its top stops at 88.
    expect(railStickyInsets(900, 1100)).toEqual({ top: -248, bottom: -288 })
    expect(railStickyInsets(720, 1100).top).toBe(720 - 48 - 1100)
    expect(railStickyInsets(1080, 1100).top).toBe(1080 - 48 - 1100)
  })

  // The QA sequence at 1440x900: a 997px rail whose column starts 153px down, scrolled down, back up, then to the top.
  it("goes down, comes back up with the page, sticks at 88, and is back at the column's top with no offset at the top", () => {
    const observers: ResizeObserverCallback[] = []
    const previousObserver = globalThis.ResizeObserver
    const previousScrollY = Object.getOwnPropertyDescriptor(window, "scrollY")
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback)
        }
        observe() {}
        disconnect() {}
      },
    )
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 900 })
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 })
    try {
      render(<PortfolioRail />)
      const column = screen.getByTestId("portfolio2-rail")
      const aside = screen.getByRole("complementary")
      const offset = () => aside.style.getPropertyValue("--rail-offset")
      // Scrolls to `y` with the rail drawn at `railTop` (what the browser's sticky gives), the column 153px - y.
      const scrollTo = (y: number, railTop: number) => {
        drawAt(aside, 153 - y, 3000)
        drawAt(column, railTop, 997)
        Object.defineProperty(window, "scrollY", { configurable: true, value: y })
        fireEvent.scroll(window)
      }
      drawAt(aside, 153, 3000)
      drawAt(column, 153, 997)
      act(() => observers.forEach((callback) => callback([], {} as ResizeObserver)))
      expect(aside.style.getPropertyValue("--rail-top")).toBe("-145px")
      expect(aside.style.getPropertyValue("--rail-bottom")).toBe("-185px")
      expect(offset()).toBe("0px")

      // Down: stuck with its bottom at 852px. The turn sets its place once; further down changes nothing.
      scrollTo(688, -145)
      expect(offset()).toBe("390px")
      scrollTo(1376, -145)
      expect(offset()).toBe("390px")
      // Up: the turn makes its drawn place its place, so it moves down with the page.
      scrollTo(1300, -145)
      expect(offset()).toBe("1002px")
      // Each scroll up follows it: stuck at 88, its place shrinks with the page.
      scrollTo(688, 88)
      expect(offset()).toBe("623px")
      scrollTo(150, 88)
      expect(offset()).toBe("85px")
      // At the top it is back where it started, at the column's top, and the offset is 0.
      scrollTo(0, 153)
      expect(offset()).toBe("0px")
      // Never past the column's end.
      scrollTo(10, 2500)
      expect(offset()).toBe(`${3000 - 997}px`)
    } finally {
      vi.stubGlobal("ResizeObserver", previousObserver)
      Reflect.deleteProperty(document.documentElement, "clientHeight")
      if (previousScrollY) Object.defineProperty(window, "scrollY", previousScrollY)
      else Reflect.deleteProperty(window, "scrollY")
    }
  })

  // M4: below lg the page reads For you, the tabs, then Hot markets and Activity, then Learn; from lg the rail spans
  // both rows on the right, so Learn stays under the tabs.
  it("comes before Learn on phones, and spans both desktop rows", () => {
    const source = readFileSync(resolve(__dirname, "../portfolio-2-client.tsx"), "utf8")
    const order = ["<PortfolioHero", "<ForYouSection", "<UnderlineTabStrip", "<PortfolioRail", "<LearnSection"].map(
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
    const classes = [
      screen.getByRole("complementary"),
      screen.getByTestId("portfolio2-rail"),
      screen.getByTestId("portfolio2-rail-spacer"),
    ].flatMap((element) => element.className.split(/\s+/))
    // Every placement, size, margin and scroll class waits for the desktop layout.
    expect(
      classes.filter((name) => /^(flex|sticky|fixed|top-|bottom-|h-|mt-|mb-|max-h-|overflow-|overscroll-)/.test(name)),
    ).toEqual([])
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
    expect(within(container).getAllByTestId("activity-rail-row")).toHaveLength(6)
    const pager = within(container).getByRole("navigation", { name: "Activity pages" })
    expect(pager.parentElement?.lastElementChild).toBe(pager)
    expect(pager.previousElementSibling?.tagName).toBe("UL")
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
        <RecentActivity rows={[row]} pageSize={6} />
      </DisplayPreferencesProvider>,
    )
    const shown = within(container).getByTestId("activity-rail-row")
    expect(shown.className).toContain("grid-cols-[32px_minmax(0,1fr)_auto]")
    const amount = within(shown).getByText("0.9708 WBTC")
    expect(amount.className).not.toContain("truncate")
    expect(shown.querySelector(".truncate")).not.toBeNull()
  })
})
