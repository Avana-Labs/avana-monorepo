import { beforeEach, expect, it, vi } from "vitest"
import { loadMarketHeroHistory } from "../market-hero-history"

const query = vi.hoisted(() => vi.fn())
const nextCache = vi.hoisted(() => vi.fn((read) => read))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ unstable_cache: nextCache }))
vi.mock("@/app/lib/convex/server-client", () => ({
  publicConvexClient: () => ({ query }),
  scopedPublicConvexClient: async () => ({ client: { query }, scopeKey: "test-network" }),
}))

beforeEach(() => {
  query.mockReset().mockResolvedValue({ points: [{ t: "2026-11-25", v: 20 }, { t: "2026-11-26", v: 30 }] })
  nextCache.mockClear()
})

it("shares one full history read across simultaneous visitors to the same pool", async () => {
  const feeds = await Promise.all(Array.from({ length: 100 }, () => loadMarketHeroHistory("pool", "market-one")))
  expect(feeds[0].heroFeed).toBeDefined()
  expect(feeds[0].heroBorrowedFeed).toBeDefined()
  expect(feeds[0].heroUtilizationFeed).toBeDefined()
  expect(feeds.every((feed) => feed === feeds[0])).toBe(true)
  expect(query.mock.calls.map(([, args]) => args.metric)).toEqual(["tvl", "borrowed", "utilization"])
  expect(nextCache).toHaveBeenCalledWith(expect.any(Function), expect.any(Array), {
    revalidate: 300,
    tags: ["public-market-history", "public-market-history:pool:market-one"],
  })
})

it("keeps products separate and retries a failed history read", async () => {
  query.mockRejectedValueOnce(new Error("backend unavailable"))
  await expect(loadMarketHeroHistory("lend", "shared-slug")).resolves.toEqual({})
  await expect(loadMarketHeroHistory("lend", "shared-slug")).resolves.toHaveProperty("heroFeed")
  await expect(loadMarketHeroHistory("asset", "shared-slug")).resolves.toHaveProperty("heroBorrowedFeed")
  expect(query.mock.calls.map(([, args]) => args.metric)).toEqual(["supply", "supply", "supply", "borrow", "utilization"])
})
