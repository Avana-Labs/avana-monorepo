import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/** Activity's Rewards tab: the AVA history the Rewards page's History tab used to list, in the Activity feed's rows. */

const state = vi.hoisted(() => ({ history: [] as unknown[], status: "Exhausted", loadMore: vi.fn() }))

vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({ results: state.history, status: state.status, loadMore: state.loadMore }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))

import { RewardsHistoryList } from "@/app/activity/rewards-history-list"

const DAY = 86_400_000

beforeEach(() => {
  state.status = "Exhausted"
  state.history = [
    { kind: "fee", key: "fee:sandbox:sim-claim-1-lend-0", points: 41, at: Date.now() - 1000 },
    { kind: "quest", key: "quest:first-lend-deposit", points: 40, at: Date.now() - 10 * DAY },
    { kind: "redemption", key: "r1", points: 500, at: Date.now() - 10 * DAY, bps: 5, endsAt: Date.now() + 20 * DAY },
  ]
})
afterEach(cleanup)

describe("Activity's Rewards tab", () => {
  it("lists each AVA under its day: the Avana mark, what it was for over its time, and the amount", () => {
    render(<RewardsHistoryList wallet="0xabc" pageSize={20} />)
    const groups = screen.getAllByRole("list")
    expect(groups).toHaveLength(2)
    expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument()
    const rows = screen.getAllByTestId("rewards-history-row")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("Fees paid")
    expect(rows[0]).toHaveTextContent("+41 AVA")
    // A quest row names its quest, not just "Quest".
    expect(within(groups[1]!).getByText("Make your first deposit")).toBeInTheDocument()
    expect(screen.queryByText("Quest")).toBeNull()
    // A redemption is spent AVA: a minus, muted, with the discount it bought.
    expect(rows[2]).toHaveTextContent("−500 AVA")
    expect(rows[2]).toHaveTextContent("5 bps off until")
    // The feed's row shape: a 32px icon column in a three-column grid.
    expect(rows[0]!.className).toContain("grid-cols-[32px_minmax(0,1fr)_auto]")
  })

  it("says so when the wallet has no AVA yet", () => {
    state.history = []
    render(<RewardsHistoryList wallet="0xabc" pageSize={20} />)
    expect(screen.getByText("No AVA yet.")).toBeInTheDocument()
  })
})
