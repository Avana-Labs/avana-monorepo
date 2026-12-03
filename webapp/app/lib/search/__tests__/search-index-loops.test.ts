import { describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/data/providers/borrow", () => ({
  fetchBorrowPage: async () => {
    throw new Error("borrow read failed")
  },
}))
vi.mock("@/app/lib/lend-system/market-hydration-server", () => ({
  fetchLendMarketSnapshots: async () => [],
}))
vi.mock("@/app/lib/loop-system/data-server", () => ({
  fetchLoopPage: async () => ({ markets: [{ id: "eth-usdt-gho", pairLabel: "ETH / USDT" }] }),
}))

describe("buildSearchIndex with a failed Borrow read", () => {
  it("still lists the Loop markets", async () => {
    const { buildSearchIndex } = await import("../search-index-server")
    const index = await buildSearchIndex()
    expect(index.pools).toEqual([])
    expect(index.assets).toEqual([])
    expect(index.loopMarkets.map((market) => market.id)).toEqual(["eth-usdt-gho"])
  })
})
