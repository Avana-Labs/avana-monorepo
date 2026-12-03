import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const DAY_MS = 86_400_000
const WALLET = "0x1111222233334444555566667777888899990000"

const state = vi.hoisted(() => ({
  sandbox: false,
  netValueUsd: 110,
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
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useIsSandbox: () => state.sandbox,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => state.sessions }))
vi.mock("@/app/dashboard/use-dashboard-portfolio-summary", () => ({
  useDashboardPortfolioSummary: () => ({ netValueUsd: state.netValueUsd, netApyPct: 0, hasNetApy: false, walletBalanceUsd: 0 }),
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
vi.mock("@/app/portfolio-2/chart/use-portfolio-history", () => ({ SANDBOX_ANCHOR_KEY: "avana.sandbox.portfolio-anchor.v1" }))
vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useAmountDisplayPreferences: () => ({ showDollarAmounts: state.showDollarAmounts, toggleShowDollarAmounts: vi.fn() }),
}))

import { AccountPanelData, portfolioDayChange } from "@/app/components/account-panel-data"
import type { AccountPanelSlot } from "@/app/components/site-chrome/account-panel-slots"
import { HERO_FIGURE_CLASS } from "@/app/lib/ui/type-scale"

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
  Object.assign(state, { sandbox: false, netValueUsd: 110, snapshots: storedDay(100), showDollarAmounts: true })
  state.sessions = { walletId: WALLET }
  state.activityProps = null
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

describe("the portfolio value's day change", () => {
  const now = Date.UTC(2026, 11, 3, 12)
  it("runs from the value a day ago to today's, as Portfolio's chart opens", () => {
    expect(portfolioDayChange([point(now - 2 * DAY_MS, 100)], 110, now)).toEqual({ text: "$10.00 (10.00%)", tone: "positive" })
    expect(portfolioDayChange([point(now - 2 * DAY_MS, 100)], 90, now)).toEqual({ text: "$10.00 (10.00%)", tone: "negative" })
  })

  it("is flat with nothing recorded yet", () => {
    expect(portfolioDayChange([], 110, now)).toEqual({ text: "$0.00 (0.00%)", tone: "positive" })
  })
})

describe("account panel data", () => {
  it("draws the value with its change and the last three Activity rows into the panel's slots", () => {
    const { value, activity, list } = slots()
    render(<AccountPanelData slots={list} />)
    expect(value).toHaveTextContent("$110.00")
    expect(value).toHaveTextContent("$10.00 (10.00%)")
    expect(activity.querySelector('[data-testid="recent-activity"]')).not.toBeNull()
    expect(state.activityProps).toMatchObject({ maxRows: 3, walletId: WALLET })
  })

  // H16: the panel's one large figure, at Portfolio 2's hero size, with its change marked as the last 24 hours'.
  it("draws the value as the hero figure with its 24h change", () => {
    const { value, list } = slots()
    render(<AccountPanelData slots={list} />)
    const figure = [...value.querySelectorAll("span")].find((span) => span.textContent === "$110.00")
    expect(figure?.className.split(" ")).toEqual(expect.arrayContaining(HERO_FIGURE_CLASS.split(" ")))
    expect(value).toHaveTextContent("24h")
  })

  it("shows the value alone until the Sandbox's history is anchored", () => {
    state.sandbox = true
    const { value, list } = slots()
    render(<AccountPanelData slots={list} />)
    expect(value).toHaveTextContent("$110.00")
    expect(value).not.toHaveTextContent("%")
  })

  it("masks the value when balances are hidden", () => {
    state.showDollarAmounts = false
    const { value, list } = slots()
    render(<AccountPanelData slots={list} />)
    expect(value).not.toHaveTextContent("$110.00")
    expect(value).toHaveTextContent("••••")
  })

  it("draws nothing outside the product sessions", () => {
    state.sessions = null
    const { value, activity, list } = slots()
    render(<AccountPanelData slots={list} />)
    expect(value).toBeEmptyDOMElement()
    expect(activity).toBeEmptyDOMElement()
  })
})
