import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketHero } from "../MarketHero"

vi.mock("@/app/components/charts/market-hero-chart", () => ({
  MarketHeroChart: ({
    feed,
    metricTabs,
    onMetricTabChange,
  }: {
    feed: { headlineValue: string }
    metricTabs: string[]
    onMetricTabChange: (tab: string) => void
  }) => (
    <div>
      {metricTabs.map((tab) => (
        <button key={tab} onClick={() => onMetricTabChange(tab)}>
          {tab}
        </button>
      ))}
      <p data-testid="headline">{feed.headlineValue}</p>
    </div>
  ),
}))
// A stable `t`, as the app's: the hero resets its tab whenever the translated tab labels change.
const translation = { t: (value: string) => value }
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => translation }))
afterEach(cleanup)

const detail = {
  id: "chain-31337-market-3-7--gho",
  market: { poolSlug: "chain-31337-market-3-7", pairLabel: "USDC / USDT", debt: { symbol: "GHO" } },
  hero: { visuals: [], chain: "Local" },
  heroFeed: { headlineValue: "$1M deposited", rangeData: { All: [] } },
  heroBorrowedFeed: { headlineValue: "$400K borrowed", rangeData: { All: [] } },
  heroUtilizationFeed: { headlineValue: "40.00%", rangeData: { All: [] } },
  heroDrawCapFeed: { headlineValue: "$900K draw cap", rangeData: { All: [] } },
  heroSpokeUtilizationFeed: { headlineValue: "44.44%", rangeData: { All: [] } },
} as unknown as LoopMarketDetail

describe("Loop market hero tabs", () => {
  it("offers Deposited, Borrowed, Draw cap and Utilization, opening on Deposited", () => {
    render(<MarketHero detail={detail} hideIdentity />)
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Deposited",
      "Borrowed",
      "Draw cap",
      "Utilization",
    ])
    expect(screen.getByTestId("headline")).toHaveTextContent("$1M deposited")
  })

  it("switches to the market's borrowed line and its Loop Spoke's draw cap and utilization", () => {
    render(<MarketHero detail={detail} hideIdentity />)
    fireEvent.click(screen.getByText("Borrowed"))
    expect(screen.getByTestId("headline")).toHaveTextContent("$400K borrowed")
    fireEvent.click(screen.getByText("Draw cap"))
    expect(screen.getByTestId("headline")).toHaveTextContent("$900K draw cap")
    fireEvent.click(screen.getByText("Utilization"))
    expect(screen.getByTestId("headline")).toHaveTextContent("44.44%")
  })
})
