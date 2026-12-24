import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TAB_CLASS, TAB_LIST_CLASS } from "@/app/lib/ui/type-scale"

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "EN" }) }))
vi.mock("@/app/lib/activity/use-session-activity-rows", () => ({
  useSessionActivityRows: () => ({ rows: [], walletId: "0x00000000000000000000000000000000000000aa", loading: false }),
}))
vi.mock("@/app/lib/transact-access", () => ({
  useTransactAccess: () => "wallet",
  useTransactAccessCta: () => ({ href: "/", label: "Connect wallet" }),
}))
vi.mock("@/app/lib/rewards/use-rewards-wallet", () => ({ useRewardsWallet: () => null }))
vi.mock("@/app/lib/ui/market-filters", () => ({ MarketFiltersBar: () => null, MarketFiltersEmptyState: () => null }))
vi.mock("@/app/dashboard/recent-activity", () => ({
  activityRowTitle: () => "",
  inferActivityTokenSymbol: () => "",
  inferActivityTokenSymbols: () => null,
  kindLabel: () => "",
  RecentActivity: () => null,
}))

import { ActivityPageClient } from "@/app/activity/activity-page-client"

afterEach(cleanup)

const words = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean)

// Josue, 23 Dec 2026: the Activity tabs take the Rewards page's tabs (Season 1, Referral, Leaderboard) at every width;
// the 14px tabs squeezed to fit a phone were too small. On a phone the seven tabs run past the screen and their row
// scrolls sideways inside itself.
describe("the Activity page's tabs", () => {
  it("are the Rewards tabs' size at every width, never shrunk on a phone", () => {
    render(<ActivityPageClient />)
    const tabs = within(screen.getByRole("tablist", { name: "Activity filters" })).getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["All", "Swap", "Earn", "Borrow", "Loop", "Umbrella", "Rewards"])
    for (const tab of tabs) {
      expect(words(tab)).toEqual(expect.arrayContaining(TAB_CLASS.split(" ")))
      // No phone-only size or squeeze: the Rewards tabs' 17px.
      expect(words(tab).filter((name) => name.startsWith("max-sm:"))).toEqual([])
    }
  })

  it("keep their natural width on a phone, so the row scrolls sideways inside itself with no scrollbar", () => {
    render(<ActivityPageClient />)
    const list = screen.getByRole("tablist", { name: "Activity filters" })
    // As wide as its tabs (the Rewards list's gaps), not squeezed to the screen.
    expect(words(list)).toEqual(expect.arrayContaining(TAB_LIST_CLASS.split(" ")))
    expect(words(list)).not.toContain("max-sm:w-full")
    expect(words(list).some((name) => /^max-sm:gap-/.test(name))).toBe(false)
    // Its own row scrolls: overflow on the strip, no scrollbar, the page never moves sideways.
    expect(words(list.parentElement)).toEqual(
      expect.arrayContaining(["max-w-full", "overflow-x-auto", "overscroll-x-contain", "[scrollbar-width:none]"]),
    )
  })
})
