import { beforeEach, expect, it, vi } from "vitest"
import { loadMarketHeroHistory, MAX_HISTORY_AGE_MS } from "../market-hero-history"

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

// Fable round 3 (22 Dec 2026): USDC/WETH on Sepolia showed a $0.00 headline and a flat chart from two days earlier.
// The cache answers with what it holds, however old, and refreshes behind the answer.
it("reads the history again when the cached copy is older than the limit, and keeps a recent copy", async () => {
  const old = { points: [{ t: "2026-12-19", v: 0 }, { t: "2026-12-20", v: 0 }] }
  const held = new Map<string, unknown>()
  // A cache that always answers with its first value, as the real one does past its revalidate time.
  nextCache.mockImplementation((read, keyParts: string[]) => async () => {
    const key = keyParts.join("|")
    if (!held.has(key)) held.set(key, await read())
    return held.get(key)
  })
  query.mockResolvedValue(old)
  const first = await loadMarketHeroHistory("pool", "stale-market")
  const lastValue = (feeds: typeof first) => feeds.heroFeed?.headlineValue
  expect(lastValue(first)).toBe("$0.00")

  query.mockResolvedValue({ points: [{ t: "2026-12-21", v: 900_000 }, { t: "2026-12-22", v: 1_030_000 }] })
  // Ten minutes on, the held copy is recent enough: no new read.
  const now = Date.now()
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000)
  query.mockClear()
  expect(lastValue(await loadMarketHeroHistory("pool", "stale-market"))).toBe("$0.00")
  expect(query).not.toHaveBeenCalled()
  // Two days on, the held copy is past the limit: the page is drawn from a new read.
  clock.mockReturnValue(now + MAX_HISTORY_AGE_MS + 2 * 86_400_000)
  expect(lastValue(await loadMarketHeroHistory("pool", "stale-market"))).toBe("$1.03M")
  clock.mockRestore()
  nextCache.mockImplementation((read) => read)
})
