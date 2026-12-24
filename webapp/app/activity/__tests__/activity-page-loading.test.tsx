import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ loading: true, props: [] as Record<string, unknown>[] }))

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "EN" }) }))
vi.mock("@/app/lib/activity/use-session-activity-rows", () => ({
  useSessionActivityRows: () => ({ rows: [], walletId: "0x00000000000000000000000000000000000000aa", loading: state.loading }),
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
  RecentActivity: (props: Record<string, unknown>) => {
    state.props.push(props)
    return null
  },
}))

import { ActivityPageClient } from "@/app/activity/activity-page-client"

afterEach(cleanup)

// QA (23 Dec): the page read "No recent activity." for a moment before the Sandbox rows arrived; the rail draws skeleton
// rows while they load, and so does the page now.
describe("the Activity page while the Sandbox rows load", () => {
  it("hands the feed its loading state, so it draws skeleton rows and not the empty line", () => {
    state.loading = true
    render(<ActivityPageClient />)
    expect(state.props.at(-1)?.loading).toBe(true)
    state.loading = false
    render(<ActivityPageClient />)
    expect(state.props.at(-1)?.loading).toBe(false)
  })
})
