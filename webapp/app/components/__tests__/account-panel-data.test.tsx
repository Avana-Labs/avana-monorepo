import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const DAY_MS = 86_400_000
const WALLET = "0x1111222233334444555566667777888899990000"

const state = vi.hoisted(() => ({
  sandbox: false,
  netValueUsd: 110,
  stakeUsd: 0,
  ready: true,
  pathname: "/portfolio",
  snapshots: undefined as unknown,
  sessions: { walletId: "0x1111222233334444555566667777888899990000" } as { walletId: string } | null,
  showDollarAmounts: true,
  activityProps: null as Record<string, unknown> | null,
}))

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useQuery: () => state.snapshots,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => state.sandbox,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => state.sessions }))
vi.mock("@/app/dashboard/use-dashboard-portfolio-summary", () => ({
  useDashboardPortfolioSummary: () => ({
    netValueUsd: state.netValueUsd,
    netApyPct: 0,
    hasNetApy: false,
    walletBalanceUsd: 0,
    ready: state.ready,
  }),
}))
vi.mock("@/app/lib/umbrella/use-umbrella-stakes", () => ({
  useUmbrellaStakes: () => ({ rows: [], totalUsd: state.stakeUsd, loaded: true }),
}))
vi.mock("@/app/lib/activity/use-session-activity-rows", () => ({
  useSessionActivityRows: () => ({ walletId: "0x1111222233334444555566667777888899990000", rows: [] }),
}))
vi.mock("@/app/dashboard/recent-activity", () => ({
  RecentActivity: (props: Record<string, unknown>) => {
    state.activityProps = props
    return <ul data-testid="recent-activity" />
  },
}))
// The borrow positions the panel hands the notifications: none here.
vi.mock("@/app/portfolio-2/use-portfolio-borrow", () => ({
  usePortfolioBorrow: () => ({ groups: [], loaded: true, session: { state: { markets: {} } } }),
}))
vi.mock("@/app/portfolio-2/chart/use-portfolio-history", () => ({
  SANDBOX_ANCHOR_KEY: "avana.sandbox.portfolio-anchor.v1",
}))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useAmountDisplayPreferences: () => ({ showDollarAmounts: state.showDollarAmounts, toggleShowDollarAmounts: vi.fn() }),
}))

import {
  AccountPanelData,
  BALANCE_SETTLE_MS,
  portfolioDayChange,
  resetSettledTotalsForTests,
  splitCents,
} from "@/app/components/account-panel-data"
import { resetAccountPanelWarmForTests, type AccountPanelSlot } from "@/app/components/site-chrome/account-panel-slots"

const point = (time: number, value: number) => ({ time, value, label: "" })

function slots(): { value: HTMLElement; activity: HTMLElement; list: AccountPanelSlot[] } {
  const value = document.body.appendChild(document.createElement("div"))
  const activity = document.body.appendChild(document.createElement("div"))
  return {
    value,
    activity,
    list: [
      { id: "value", kind: "value", element: value },
      { id: "activity", kind: "activity", element: activity },
    ],
  }
}

/** A stored day two days back: the change runs from it to today's value, as on Portfolio's 1D chart. */
function storedDay(netValueUsd: number) {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS
  return [{ day: today - 2 * DAY_MS, netValueUsd, suppliedUsd: 0, borrowedUsd: 0, lowestHealthFactor: null }]
}

beforeEach(() => {
  Object.assign(state, {
    sandbox: false,
    netValueUsd: 110,
    stakeUsd: 0,
    ready: true,
    pathname: "/portfolio",
    snapshots: storedDay(100),
    showDollarAmounts: true,
  })
  state.sessions = { walletId: WALLET }
  state.activityProps = null
  window.sessionStorage.clear()
  window.localStorage.clear()
  resetSettledTotalsForTests()
  resetAccountPanelWarmForTests()
})
afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
  vi.useRealTimers()
})

/** Renders the panel's parts and lets the total settle (BALANCE_SETTLE_MS). */
function renderSettled(list: AccountPanelSlot[]) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const view = render(<AccountPanelData slots={list} />)
  act(() => {
    vi.advanceTimersByTime(BALANCE_SETTLE_MS)
  })
  return view
}

describe("the portfolio value's day change", () => {
  const now = Date.UTC(2026, 11, 3, 12)
  it("runs from the value a day ago to today's, as Portfolio's chart opens", () => {
    expect(portfolioDayChange([point(now - 2 * DAY_MS, 100)], 110, now)).toEqual({
      text: "$10.00 (10.00%)",
      tone: "positive",
    })
    expect(portfolioDayChange([point(now - 2 * DAY_MS, 100)], 90, now)).toEqual({
      text: "$10.00 (10.00%)",
      tone: "negative",
    })
  })

  it("is flat with nothing recorded yet", () => {
    expect(portfolioDayChange([], 110, now)).toEqual({ text: "$0.00 (0.00%)", tone: "positive" })
  })
})

describe("account panel data", () => {

  it("splits the cents off with either decimal mark, and leaves other values whole", () => {
    expect(splitCents("$805,345.61")).toEqual(["$805,345", ".61"])
    expect(splitCents("805.345,61 €")).toEqual(["805.345,61 €", ""])
    expect(splitCents("€805.345,61")).toEqual(["€805.345", ",61"])
    expect(splitCents("$1.2K")).toEqual(["$1.2K", ""])
  })
})

// The panel's total never shows a partial sum, and it is the same whatever page it opens on.
describe("account panel total", () => {
  // The sheet read $13,095.29 less than Portfolio, the Umbrella stake.
  it("counts the Umbrella stake, as Portfolio and Ask AI do", () => {
    state.stakeUsd = 13_095.29
    const { value, list } = slots()
    renderSettled(list)
    expect(value).toHaveTextContent("$13,205.29")
  })

  it("holds a fixed-size placeholder until every input has arrived and the total has held still", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    state.ready = false
    state.netValueUsd = 40
    const { value, list } = slots()
    const view = render(<AccountPanelData slots={list} />)
    expect(value.querySelector("[data-account-balance-placeholder]")).not.toBeNull()
    expect(value).not.toHaveTextContent("$")
    // The inputs arrive, and market prices keep moving the sum: still the placeholder.
    state.ready = true
    state.netValueUsd = 90
    view.rerender(<AccountPanelData slots={list} />)
    act(() => {
      vi.advanceTimersByTime(BALANCE_SETTLE_MS - 100)
    })
    state.netValueUsd = 110
    view.rerender(<AccountPanelData slots={list} />)
    act(() => {
      vi.advanceTimersByTime(BALANCE_SETTLE_MS - 100)
    })
    expect(value).not.toHaveTextContent("$")
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(value.querySelector("[data-account-balance]")).toHaveTextContent("$110.00")
    expect(value).not.toHaveTextContent("$90.00")
  })
})
