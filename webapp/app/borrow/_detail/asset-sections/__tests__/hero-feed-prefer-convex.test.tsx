import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { AssetHero } from "../AssetHero"

vi.mock("@/app/components/charts/market-hero-chart", () => ({
  MarketHeroChart: ({ feed }: { feed: { headlineValue: string } }) => <div>{feed.headlineValue}</div>,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))
afterEach(cleanup)

describe("public asset hero data", () => {
  it("renders the server-provided live feed without a wallet session", () => {
    const detail = {
      id: "usdc", hero: { symbol: "USDC" }, heroMetric: { series: {} },
      heroFeed: { headlineValue: "$1,234 live supply" },
    } as unknown as AssetDetail
    render(<AssetHero detail={detail} hideIdentity />)
    expect(screen.getByText("$1,234 live supply")).toBeInTheDocument()
  })
})
