import { describe, expect, it, vi } from "vitest"

// Sepolia's swap lists AAPL and NVDA, which the oracle does not quote: the Buy picker showed them with no price.

vi.mock("next/cache", () => ({ unstable_cache: (read: () => unknown) => read }))
vi.mock("@/app/lib/performance/server-seed", () => ({ waitForServerSeed: (seed: unknown) => seed }))
vi.mock("@/app/lib/prices/canonical", () => ({ setCanonicalPrices: vi.fn() }))
vi.mock("@/app/lib/detail-page/report-server-fetch-failure", () => ({ reportServerFetchFailure: vi.fn() }))
vi.mock("@/app/lib/convex/server-client", () => ({
  scopedPublicConvexClient: async () => ({ client: {}, scopeKey: "ethereum-sepolia" }),
}))
vi.mock("@/app/lib/prices/server-snapshot", () => ({ fetchTokenPrices: async () => ({ eth: 3000, usdc: 1 }) }))
vi.mock("@/app/api/stock-prices/fetch-stock-prices", () => ({ fetchStockTickerPrices: async () => ({ AAPL: 250 }) }))

describe("server price seed on a chain", () => {
  it("prices the tokenized stocks beside the oracle's tokens", async () => {
    const { loadServerTokenPrices } = await import("@/app/lib/prices/server-hydrate")
    const prices = await loadServerTokenPrices()
    expect(prices.eth).toBe(3000)
    expect(prices.aapl).toBe(250)
    // No live quote: the registry baseline, never unpriced.
    expect(prices.nvda).toBeGreaterThan(0)
  })
})
