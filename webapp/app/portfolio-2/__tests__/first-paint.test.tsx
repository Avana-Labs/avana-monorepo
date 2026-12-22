import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { NetworkModeProvider } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { TransactAccessContext } from "@/app/lib/transact-access"
import type { ComboSeries } from "../chart/combo-chart-model"
import { PortfolioComboChart } from "../chart/portfolio-combo-chart"
import { PortfolioPhoneBar } from "../phone-bar"
import { pendingSummaryRows, PortfolioHero, summaryRows, type PortfolioFigures } from "../portfolio-hero"

// The hero's own frame: the test reads the summary it is handed.
vi.mock("@/app/components/charts/market-hero-chart", () => ({
  MarketHeroChart: (props: { aside?: ReactNode }) => <div data-testid="market-hero-chart">{props.aside}</div>,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }),
  useQuery: () => undefined,
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: false }))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const ZERO: PortfolioFigures = {
  netValueUsd: 0,
  netApyPct: null,
  suppliedUsd: 0,
  suppliedApyPct: null,
  borrowedUsd: 0,
  borrowedCaption: null,
  lowestHealthFactor: null,
  lowestHealthWhere: null,
  availableToBorrowUsd: 0,
  spokeCount: 0,
}
const NO_HISTORY: ComboSeries = { netValue: [], supplied: [], borrowed: [], healthFactor: [] }
const DAY = 86_400_000
const LINES: ComboSeries = {
  netValue: [
    { time: 0, value: 900, label: "" },
    { time: DAY, value: 1_000, label: "" },
  ],
  supplied: [],
  borrowed: [],
  healthFactor: [],
}

function chart() {
  return (
    <PortfolioComboChart
      series={LINES}
      shown={["netValue"]}
      domain={{ min: 0, max: DAY }}
      hidden={false}
      formatUsd={(value) => `$${value}`}
    />
  )
}

// Measured on the live Portfolio (phone, 22 Dec 2026): when the figures landed, the pinned bar was at y 1513 and 732px
// wide for one frame, then back (a 0.09 layout shift). The chart opened 720px wide and measured its box after painting.
describe("the Portfolio chart's first frame", () => {
  it("draws nothing before its box is measured, never a chart wider than a phone", () => {
    const html = renderToString(chart())
    expect(html).toContain("portfolio2-combo-chart")
    expect(html).not.toContain("<svg")
    expect(html).not.toContain("720")
  })

  it("is its box's width from the first frame it draws", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(351)
    const view = render(chart())
    const svg = view.container.querySelector("svg") as SVGSVGElement
    expect(svg.getAttribute("width")).toBe("351")
  })
})

function hero(mode: NetworkModeId, figures: PortfolioFigures, figuresPending: boolean) {
  return (
    <NetworkModeProvider mode={mode}>
      <DisplayPreferencesProvider>
        <PortfolioHero figures={figures} history={NO_HISTORY} figuresPending={figuresPending} />
      </DisplayPreferencesProvider>
    </NetworkModeProvider>
  )
}
const summaryLabels = () =>
  [...screen.getByTestId("portfolio2-hero-summary").querySelectorAll("dt")].map((label) => label.textContent)

// Measured on the live Portfolio: the first paint's three rows grew to five while the figures were still loading, and
// the chart, For you and the tabs moved 36px down a phone (a 0.02 layout shift on every first visit).
describe("the Portfolio summary while the figures load", () => {
  it("holds the starter wallet's five rows in the Sandbox, whatever has arrived so far", () => {
    // The starter wallet as it settles: supplied, pledged, staked, borrowed and room to borrow.
    const starter = { ...ZERO, suppliedUsd: 300_000, pledgedUsd: 31_899, stakedUsd: 12_995, borrowedUsd: 125_000, availableToBorrowUsd: 21_978 }
    const settled = summaryRows(starter).map((row) => row.label)
    expect(pendingSummaryRows(true).map((row) => row.label)).toEqual(settled)

    // Nothing in yet, then half of it: the same five rows, each a grey bar.
    const view = render(hero("sandbox", ZERO, true))
    expect(summaryLabels()).toEqual(settled)
    view.rerender(hero("sandbox", { ...ZERO, suppliedUsd: 300_000 }, true))
    expect(summaryLabels()).toEqual(settled)
    expect(screen.getAllByTestId("portfolio2-summary-pending")).toHaveLength(5)
    // Settled: the same rows, now with their figures.
    view.rerender(hero("sandbox", starter, false))
    expect(summaryLabels()).toEqual(settled)
    expect(screen.queryByTestId("portfolio2-summary-pending")).toBeNull()
  })

  it("holds the three rows every wallet shows on a network, where most new wallets fill no other", () => {
    const empty = summaryRows(ZERO).map((row) => row.label)
    expect(pendingSummaryRows(false).map((row) => row.label)).toEqual(empty)
    render(hero("ethereum-sepolia", { ...ZERO, suppliedUsd: 10, pledgedUsd: 5, stakedUsd: 2 }, true))
    expect(summaryLabels()).toEqual(empty)
  })
})

describe("the Portfolio's phone bar while the wallet loads", () => {
  const props = { tab: "wallet" as const, borrowGroups: [], pledgeable: [], loops: [], loopable: [], deposits: [], depositable: [] }
  const bar = (extra: Partial<Parameters<typeof PortfolioPhoneBar>[0]>) => (
    <TransactAccessContext.Provider value="ready">
      <PortfolioPhoneBar {...props} {...extra} />
    </TransactAccessContext.Provider>
  )

  it("keeps the second button's place, so the first one never halves when it lands", () => {
    const view = render(bar({ holdSecond: true }))
    const frame = view.container.querySelector('[data-frame="mobile-bar"]') as HTMLElement
    expect(frame.className).toContain("grid-cols-2")
    expect(screen.getByTestId("portfolio2-phone-bar-pending")).toBeInTheDocument()
    // The wallet's tokens are in before the figures settle: the button takes the place it was kept.
    view.rerender(bar({ holdSecond: true, depositable: ["gho"] }))
    expect(frame.isConnected).toBe(true)
    expect(frame.className).toContain("grid-cols-2")
    expect(screen.queryByTestId("portfolio2-phone-bar-pending")).toBeNull()
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Swap", "Deposit"])
  })

  it("holds no place once the wallet is in, or where a second action is not expected", () => {
    const view = render(bar({}))
    const frame = view.container.querySelector('[data-frame="mobile-bar"]') as HTMLElement
    expect(frame.className).toContain("grid-cols-1")
    expect(screen.queryByTestId("portfolio2-phone-bar-pending")).toBeNull()
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Swap"])
  })
})
