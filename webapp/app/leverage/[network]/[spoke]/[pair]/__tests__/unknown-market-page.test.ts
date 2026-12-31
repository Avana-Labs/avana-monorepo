import { describe, expect, it, vi } from "vitest"

const lookups = vi.hoisted(() => ({ market: { found: false, otherNetwork: null } as Record<string, unknown>, detail: null as unknown }))

vi.mock("server-only", () => ({}))
vi.mock("next/server", () => ({ connection: async () => {} }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404")
  },
}))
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
vi.mock("@/app/lib/loop-system/data-server", () => ({ fetchLoopMarketDetail: async () => lookups.detail }))
vi.mock("@/app/lib/loop-system/market-labels", () => ({ translateLoopMarketTitle: () => "" }))
vi.mock("@/app/lib/loop-system/content", () => ({ loopAboutDescription: () => "", loopFaqs: () => [] }))
vi.mock("@/app/lib/market-address/route-segments", () => ({ marketOfRoute: async () => ({ ...lookups.market, path: "/leverage/x" }) }))
vi.mock("@/app/not-found-content", () => ({ NotFoundContent: function NotFoundContent() { return null } }))
vi.mock("../page-client-shell", () => ({ LoopMarketDetailClientShell: () => null }))
vi.mock("@/app/lib/seo-metadata", () => ({ buildSeoMetadata: () => ({}) }))
vi.mock("@/app/lib/site-url", () => ({ SITE_URL: "https://example.test" }))
vi.mock("@/app/components/page-transition", () => ({ PageTransition: ({ children }: { children: unknown }) => children }))

const props = (borrow?: string) => ({
  params: Promise.resolve({ network: "sepolia", spoke: "nope", pair: "nope" }),
  searchParams: Promise.resolve(borrow ? { borrow } : {}),
})

// The page runs after its loading frame has streamed: a notFound() thrown there failed that boundary (React #419).
describe("an unknown Loop market address", () => {
  it("renders the 404 page instead of throwing", async () => {
    const { default: LoopMarketDetailPage } = await import("../page")
    const page = (await LoopMarketDetailPage(props())) as { type: { name: string }; props: Record<string, unknown> }
    expect(page.type.name).toBe("NotFoundContent")
    expect(page.props).toEqual({})
  })

  it("renders the 404 page when its market has no detail", async () => {
    lookups.market = { found: true, id: "loop-1" }
    const { default: LoopMarketDetailPage } = await import("../page")
    const page = (await LoopMarketDetailPage(props("usdt"))) as { type: { name: string } }
    expect(page.type.name).toBe("NotFoundContent")
  })
})
