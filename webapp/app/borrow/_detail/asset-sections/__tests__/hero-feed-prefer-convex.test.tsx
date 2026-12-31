import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { AssetHero } from "../AssetHero"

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
        <button key={tab} type="button" onClick={() => onMetricTabChange(tab)}>
          {tab}
        </button>
      ))}
      <p>{feed.headlineValue}</p>
    </div>
  ),
}))
// One translator for the whole page, as in the app: the tabs keep the one the viewer picked.
const translation = { t: (value: string) => value }
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => translation }))
afterEach(cleanup)

const detail = {
  id: "usdc",
  hero: { symbol: "USDC" },
  heroMetric: { series: {} },
  heroFeed: { headlineValue: "$1,234 Hub supply" },
  heroBorrowedFeed: { headlineValue: "$567 borrowed by this Spoke" },
} as unknown as AssetDetail

describe("public asset hero data", () => {
  it("opens on Utilization, and shows the Hub figure while the asset has no utilization history", () => {
    render(<AssetHero detail={detail} hideIdentity />)
    expect(screen.getByText("$1,234 Hub supply")).toBeInTheDocument()
  })

  it("leads Borrowed with the Spoke's own server-provided feed without a wallet session", () => {
    render(<AssetHero detail={detail} hideIdentity />)
    fireEvent.click(screen.getByRole("button", { name: "Borrowed" }))
    expect(screen.getByText("$567 borrowed by this Spoke")).toBeInTheDocument()
  })
})
