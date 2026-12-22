import { afterEach, beforeEach, expect, it, vi } from "vitest"

/**
 * Convex bill for page renders: a render's public reads are shared for a minute on the server instance, so the calls
 * follow the number of distinct reads, never the number of views.
 */
const convex = vi.hoisted(() => ({ calls: [] as string[], fail: false }))
vi.mock("server-only", () => ({}))
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    async query(query: unknown, args: unknown) {
      const { getFunctionName } = await import("convex/server")
      convex.calls.push(`${getFunctionName(query as never)}:${JSON.stringify(args)}`)
      if (convex.fail) throw new Error("Convex is down")
      return { rows: [{ slug: "usdc", tvl: 1n }] }
    }
  },
}))
vi.mock("@/app/lib/network-mode/server", () => ({ isSandboxRequest: async () => false, readNetworkMode: async () => null }))
vi.mock("@/app/lib/network-mode/modes", async (original) => ({
  ...(await original<typeof import("@/app/lib/network-mode/modes")>()),
  isNetworkModeRolloutEnabled: () => false,
}))

import { api } from "@/convex/_generated/api"
import { preloadedQueryResult } from "convex/nextjs"
import { preloadDetailQuickStats } from "@/app/lib/detail-page/quick-stats-preload"
import { publicConvexClient, resetSharedReads, SHARED_READ_SECONDS } from "../server-client"

/** What one detail page render reads: its market, its figures, its addresses. */
const renderDetailPage = (slug: string) =>
  Promise.all([
    publicConvexClient()!.query(api.detailHydration.getBorrowPoolDetail, { slug }),
    publicConvexClient()!.query(api.markets.getMarketSnapshot, { scope: "pool", slug }),
    publicConvexClient()!.query(api.contractAddresses.listPoolAddresses, { poolSlug: slug }),
    publicConvexClient()!.query(api.markets.listMarketVisuals, {}),
    preloadDetailQuickStats("pool", slug),
  ])

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud")
  resetSharedReads()
  Object.assign(convex, { calls: [], fail: false })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

// COST BUDGET: 10,000 views of one page in a minute are 5 Convex calls (its 5 distinct reads), not 50,000.
it("asks Convex once per distinct read for 10,000 renders of a page in a minute", async () => {
  for (let batch = 0; batch < 100; batch++) await Promise.all(Array.from({ length: 100 }, () => renderDetailPage("usdc-usdt")))
  expect(convex.calls).toHaveLength(5)
  expect(new Set(convex.calls).size).toBe(5)
  // The next minute's views ask once more each, and another market only for what is its own.
  vi.advanceTimersByTime(SHARED_READ_SECONDS * 1_000 + 1)
  await Promise.all(Array.from({ length: 1_000 }, () => renderDetailPage("usdc-usdt")))
  expect(convex.calls).toHaveLength(10)
  await Promise.all(Array.from({ length: 1_000 }, () => renderDetailPage("wbtc-eth")))
  expect(convex.calls).toHaveLength(14)
})

it("gives every render its own copy of the answer, quick stats in Convex's preloaded shape", async () => {
  const [first] = await renderDetailPage("usdc-usdt")
  ;(first as unknown as { rows: unknown[] }).rows.length = 0
  const [second, , , , stats] = await renderDetailPage("usdc-usdt")
  expect(second).toEqual({ rows: [{ slug: "usdc", tvl: 1n }] })
  expect(preloadedQueryResult(stats!)).toEqual({ rows: [{ slug: "usdc", tvl: 1n }] })
})

it("never keeps a failed read", async () => {
  convex.fail = true
  await expect(publicConvexClient()!.query(api.markets.listMarketVisuals, {})).rejects.toThrow("Convex is down")
  expect(await preloadDetailQuickStats("pool", "usdc-usdt")).toBeNull()
  convex.fail = false
  await expect(publicConvexClient()!.query(api.markets.listMarketVisuals, {})).resolves.toBeDefined()
  expect(convex.calls).toHaveLength(3)
})
