import { beforeEach, describe, expect, it, vi } from "vitest"

const { cacheCalls, query, readSnapshots, readSparklines, fetchSnapshots, fetchSparklines } = vi.hoisted(() => ({
  cacheCalls: [] as { keyParts: readonly string[]; revalidate?: number }[],
  query: vi.fn(),
  readSnapshots: vi.fn(),
  readSparklines: vi.fn(),
  fetchSnapshots: vi.fn(),
  fetchSparklines: vi.fn(),
}))

vi.mock("next/cache", () => ({
  unstable_cache: (read: () => Promise<unknown>, keyParts: readonly string[], options: { revalidate?: number }) => {
    cacheCalls.push({ keyParts, revalidate: options.revalidate })
    return read
  },
}))
vi.mock("@/app/lib/convex/server-client", () => ({
  scopedPublicConvexClient: async () => ({ client: { query }, scopeKey: "test-network" }),
  readScopeKey: async () => "test-network",
}))
vi.mock("@/app/lib/network-mode/server", () => ({ isSandboxRequest: async () => true }))
vi.mock("@/app/lib/lend-system/market-hydration-server", () => ({
  readLendMarketSnapshots: readSnapshots,
  readLendSparklines: readSparklines,
  fetchLendMarketSnapshots: fetchSnapshots,
  fetchLendSparklines: fetchSparklines,
}))

import { LEND_PAGE_FRESH_SECONDS, liveLendPageSource } from "@/app/lib/data/providers/lend/source"

describe("Lend page source", () => {
  beforeEach(() => {
    cacheCalls.length = 0
    for (const fn of [query, readSnapshots, readSparklines, fetchSnapshots, fetchSparklines]) fn.mockReset()
    readSparklines.mockResolvedValue({})
    fetchSnapshots.mockResolvedValue([])
    fetchSparklines.mockResolvedValue({})
  })

  it("shares the page's public reads across requests, per network mode, for the edge copy's freshness", async () => {
    readSnapshots.mockResolvedValue([])
    const response = await liveLendPageSource.getLendPageData()

    expect(cacheCalls).toEqual([{ keyParts: ["lend-page-v2", "test-network"], revalidate: LEND_PAGE_FRESH_SECONDS }])
    expect(LEND_PAGE_FRESH_SECONDS).toBe(10)
    expect(readSnapshots).toHaveBeenCalledWith({ query })
    expect(fetchSnapshots).not.toHaveBeenCalled()
    expect(response.data.markets).toEqual([])
  })

  it("never caches a failed read: the live path reads again and renders what it has", async () => {
    readSnapshots.mockRejectedValue(new Error("Convex unreachable"))
    const response = await liveLendPageSource.getLendPageData()

    expect(fetchSnapshots).toHaveBeenCalledTimes(1)
    expect(fetchSparklines).toHaveBeenCalledTimes(1)
    expect(response.data.markets).toEqual([])
  })
})
