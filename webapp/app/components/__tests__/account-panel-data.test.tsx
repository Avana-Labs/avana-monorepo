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
import {
  resetAccountPanelWarmForTests,
  useAccountPanelOpen,
  useAccountPanelWarm,
  warmAccountPanel,
  type AccountPanelSlot,
} from "@/app/components/site-chrome/account-panel-slots"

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
  it("draws the value with its change and the last eight Activity rows, in the panel's rows, into the slots", () => {
    const { value, activity, list } = slots()
    renderSettled(list)
    expect(value).toHaveTextContent("$110.00")
    expect(value).toHaveTextContent("$10.00 (10.00%)")
    expect(activity.querySelector('[data-testid="recent-activity"]')).not.toBeNull()
    expect(state.activityProps).toMatchObject({ maxRows: 8, variant: "panel", walletId: WALLET })
  })

  // H18: a 22px balance in the app's normal figures (no tabular spacing), its cents muted, the 24h change small under it.
  it("draws the value at 22px with muted cents and its 24h change", () => {
    const { value, list } = slots()
    renderSettled(list)
    const balance = value.querySelector("[data-account-balance]")
    expect(balance).toHaveTextContent("$110.00")
    expect(balance?.className.split(" ")).toEqual(expect.arrayContaining(["text-[22px]", "font-normal"]))
    expect(balance?.className).not.toMatch(/tabular|font-data/)
    expect(balance?.querySelector(".text-muted-foreground")).toHaveTextContent(/^\.00$/)
    expect(value).toHaveTextContent("24h")
    // No "Net value" label over it (Josue, 5 Dec); screen readers still hear what the figure is.
    expect(value).not.toHaveTextContent("Net value")
    expect(balance).toHaveAttribute("aria-label", "Net value: $110.00")
  })

  it("splits the cents off with either decimal mark, and leaves other values whole", () => {
    expect(splitCents("$805,345.61")).toEqual(["$805,345", ".61"])
    expect(splitCents("805.345,61 €")).toEqual(["805.345,61 €", ""])
    expect(splitCents("€805.345,61")).toEqual(["€805.345", ",61"])
    expect(splitCents("$1.2K")).toEqual(["$1.2K", ""])
  })

  it("shows the value alone until the Sandbox's history is anchored", () => {
    state.sandbox = true
    const { value, list } = slots()
    renderSettled(list)
    expect(value).toHaveTextContent("$110.00")
    expect(value).not.toHaveTextContent("%")
  })

  it("masks the value when balances are hidden", () => {
    state.showDollarAmounts = false
    const { value, list } = slots()
    renderSettled(list)
    expect(value).not.toHaveTextContent("$110.00")
    expect(value).toHaveTextContent("••••")
  })

  it("draws nothing outside the product sessions", () => {
    state.sessions = null
    const { value, activity, list } = slots()
    renderSettled(list)
    expect(value).toBeEmptyDOMElement()
    expect(activity).toBeEmptyDOMElement()
  })
})

// AN-11: the panel's total never shows a partial sum, and it is the same whatever page it opens on.
describe("account panel total", () => {
  // SM-8 (P0): the sheet read $13,095.29 less than Portfolio, the Umbrella stake.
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

  it("shows the last settled total at once when the panel opens again, then the live one once it settles", () => {
    const first = slots()
    renderSettled(first.list)
    expect(first.value.querySelector("[data-account-balance]")).toHaveTextContent("$110.00")
    cleanup()
    document.body.innerHTML = ""

    // Reopened: the sessions are loading again and the sum is partial, yet no placeholder and no partial sum shows.
    state.ready = false
    state.netValueUsd = 40
    const again = slots()
    const view = render(<AccountPanelData slots={again.list} />)
    expect(again.value.querySelector("[data-account-balance-placeholder]")).toBeNull()
    expect(again.value.querySelector("[data-account-balance]")).toHaveTextContent("$110.00")

    state.ready = true
    state.netValueUsd = 120
    view.rerender(<AccountPanelData slots={again.list} />)
    act(() => {
      vi.advanceTimersByTime(BALANCE_SETTLE_MS)
    })
    expect(again.value.querySelector("[data-account-balance]")).toHaveTextContent("$120.00")
  })

  // UX8 (Josue, 5 Dec): the first open of a tab still waited behind the placeholder.
  it("opens on the total settled ahead of the click, once the account trigger was reached", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    // Reached, not open: no slots, yet the total loads and settles.
    const warming = render(<AccountPanelData slots={[]} />)
    act(() => {
      vi.advanceTimersByTime(BALANCE_SETTLE_MS)
    })
    warming.unmount()

    // The click: the panel's own sessions are still settling, yet it opens on the total with no placeholder.
    state.ready = false
    state.netValueUsd = 40
    const { value, list } = slots()
    render(<AccountPanelData slots={list} />)
    expect(value.querySelector("[data-account-balance-placeholder]")).toBeNull()
    expect(value.querySelector("[data-account-balance]")).toHaveTextContent("$110.00")
  })

  it("shows a total settled while the panel is already open and still on its placeholder", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    state.ready = false
    const { value, list } = slots()
    render(<AccountPanelData slots={list} />)
    expect(value.querySelector("[data-account-balance-placeholder]")).not.toBeNull()
    state.ready = true
    render(<AccountPanelData slots={[]} />)
    act(() => {
      vi.advanceTimersByTime(BALANCE_SETTLE_MS)
    })
    expect(value.querySelector("[data-account-balance]")).toHaveTextContent("$110.00")
  })

  it("keeps the last total for every tab, so a new tab opens on it too", () => {
    const first = slots()
    renderSettled(first.list)
    cleanup()
    document.body.innerHTML = ""
    // A new tab: nothing in memory, only what the browser kept.
    resetSettledTotalsForTests()
    state.ready = false
    state.netValueUsd = 40
    const again = slots()
    render(<AccountPanelData slots={again.list} />)
    expect(again.value.querySelector("[data-account-balance]")).toHaveTextContent("$110.00")
  })

  it.each([false, true])(
    "draws the same total and rows on /portfolio, /lend and /umbrella (Sandbox: %s)",
    (sandbox) => {
      const shown = ["/portfolio", "/earn", "/umbrella"].map((pathname) => {
        state.pathname = pathname
        state.sandbox = sandbox
        const { value, activity, list } = slots()
        renderSettled(list)
        const result = { value: value.textContent, activity: activity.innerHTML, props: { ...state.activityProps } }
        cleanup()
        document.body.innerHTML = ""
        vi.useRealTimers()
        return result
      })
      expect(shown[1]).toEqual(shown[0])
      expect(shown[2]).toEqual(shown[0])
      expect(shown[0]?.value).toContain("$110.00")
    },
  )
})

describe("the account trigger's warm-up (UX8)", () => {
  function Probe() {
    return <span data-open={String(useAccountPanelOpen())} data-warm={String(useAccountPanelWarm())} />
  }

  it("widens the sessions to Portfolio's and settles the total once the trigger is reached, before any open", () => {
    const view = render(<Probe />)
    const probe = () => view.container.querySelector("span")!
    expect(probe()).toHaveAttribute("data-open", "false")
    expect(probe()).toHaveAttribute("data-warm", "false")
    act(() => warmAccountPanel())
    expect(probe()).toHaveAttribute("data-open", "true")
    expect(probe()).toHaveAttribute("data-warm", "true")
  })
})
