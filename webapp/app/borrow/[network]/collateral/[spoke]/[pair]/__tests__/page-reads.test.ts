import { describe, expect, it, vi } from "vitest"

const calls: string[] = []
let releaseDetail: (value: unknown) => void = () => {}

vi.mock("server-only", () => ({}))
vi.mock("next/server", () => ({ connection: async () => {} }))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found") } }))
vi.mock("@/app/lib/i18n/server-title", () => ({
  localizedTitle: async (title: string) => title,
  serverTitleTranslator: async () => (key: string) => key,
}))
vi.mock("@/app/components/seo/schema", () => ({
  SchemaMarkup: () => null,
  buildBreadcrumbSchema: () => ({}),
  buildFaqSchema: () => ({}),
  buildWebPageSchema: () => ({}),
}))
vi.mock("@/app/lib/borrow-detail/convex-detail", () => ({
  applyPoolPreloadedOverlays: (detail: unknown) => detail,
  getPoolDetailFromConvex: () => {
    calls.push("detail")
    return new Promise((resolve) => (releaseDetail = resolve))
  },
}))
vi.mock("@/app/lib/detail-page/market-hero-history", () => ({ loadPoolBandsHeroHistory: async () => ({}) }))
vi.mock("@/app/lib/chart-feeds/compact", () => ({ compactHeroFeeds: (feeds: unknown) => feeds }))
vi.mock("@/app/lib/chart-feeds", () => ({ withPledgedTip: (feeds: unknown) => feeds }))
vi.mock("@/app/lib/detail-page/collateral-bands-server", () => ({
  fetchCollateralMarketDocs: async () => [],
  fetchCollateralBands: async () => {
    calls.push("bands")
    return []
  },
}))
vi.mock("@/app/lib/data/providers/borrow", () => ({ fetchBorrowPage: async () => null }))
vi.mock("@/app/lib/borrow-system/pool-groups", () => ({
  canonicalBandSlug: (id: string) => id,
  groupBorrowPoolRows: () => [],
  poolBandSlugs: (slug: string) => [slug],
}))
vi.mock("@/app/lib/detail-page/quick-stats-preload", () => ({ preloadDetailQuickStats: async () => null }))
vi.mock("@/app/lib/detail-page/apply-preloaded-overlays", () => ({ readPreloadedQuickStats: () => undefined }))
vi.mock("@/app/lib/market-address/route-segments", () => ({
  marketOfRoute: () => ({ found: true, id: "pool-1", path: "/borrow/x" }),
}))
vi.mock("@/app/not-found-content", () => ({ NotFoundContent: () => null }))
vi.mock("../page-client-shell", () => ({ BorrowMarketDetailClientShell: () => null }))
vi.mock("@/app/lib/seo-metadata", () => ({ buildSeoMetadata: () => ({}) }))
vi.mock("@/app/lib/site-url", () => ({ SITE_URL: "https://example.test" }))
vi.mock("@/app/components/page-transition", () => ({ PageTransition: ({ children }: { children: unknown }) => children }))

describe("the Borrow market page's server reads", () => {
  it("reads the bands while the market detail is still loading", async () => {
    const { default: MarketDetailPage } = await import("../page")
    const page = MarketDetailPage({ params: Promise.resolve({ network: "sepolia", spoke: "main", pair: "usdc-usdt" }) })
    await vi.waitFor(() => expect(calls).toContain("detail"))
    await vi.waitFor(() => expect(calls).toContain("bands"))
    releaseDetail({ hero: { name: "USDC / USDT" }, about: { description: "" }, faqs: [], row: {} })
    await page
  })
})
