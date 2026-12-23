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
  it("leads with the Spoke's own server-provided borrowed feed without a wallet session", () => {
    const detail = {
      id: "usdc", hero: { symbol: "USDC" }, heroMetric: { series: {} },
      heroFeed: { headlineValue: "$1,234 Hub supply" },
      heroBorrowedFeed: { headlineValue: "$567 borrowed by this Spoke" },
    } as unknown as AssetDetail
    render(<AssetHero detail={detail} hideIdentity />)
    expect(screen.getByText("$567 borrowed by this Spoke")).toBeInTheDocument()
  })
})
