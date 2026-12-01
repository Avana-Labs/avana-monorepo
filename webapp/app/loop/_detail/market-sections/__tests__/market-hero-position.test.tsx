import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketHero } from "../MarketHero"

vi.mock("@/app/components/charts/market-hero-chart", () => ({
  MarketHeroChart: ({
    feed,
    emptyMessage,
    metricTabs,
    onMetricTabChange,
  }: {
    feed: { headlineValue: string; rangeData: { All: { value: number }[] } }
    emptyMessage?: string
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
      <p data-testid="last">{feed.rangeData.All.at(-1)?.value ?? "none"}</p>
      {emptyMessage ? <p>{emptyMessage}</p> : null}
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
  heroFeed: { headlineValue: "$1M supplied", rangeData: { All: [] } },
} as unknown as LoopMarketDetail

function renderWith(positions: { marketSlug: string; collateralValueUsd: number }[]) {
  const session = { positions, transactionHistory: [] } as never
  render(
    <LoopSessionContext.Provider value={session}>
      <MarketHero detail={detail} hideIdentity />
    </LoopSessionContext.Provider>,
  )
  fireEvent.click(screen.getByText("Your position"))
}

describe("Loop market hero: Your position", () => {
  it("values the wallet's NFTs of the market's pool (positions carry the pool slug, not the Loop market's)", () => {
    renderWith([
      { marketSlug: "chain-31337-market-3-7", collateralValueUsd: 29_215 },
      { marketSlug: "chain-31337-market-3-8", collateralValueUsd: 1_000 },
    ])
    expect(screen.getByTestId("last")).toHaveTextContent("29215")
    expect(screen.queryByText("No position in this market")).toBeNull()
  })

  it("shows the empty state instead of a flat $0 line without a position", () => {
    renderWith([{ marketSlug: "chain-31337-market-3-8", collateralValueUsd: 1_000 }])
    expect(screen.getByText("No position in this market")).toBeInTheDocument()
    expect(screen.getByTestId("last")).toHaveTextContent("none")
  })
})
