import { describe, expect, it, vi } from "vitest"
import type { LoopMarket } from "@/app/lib/loop-system/types"

const DAY = 86_400

vi.mock("server-only", () => ({}))
vi.mock("@/convex/_generated/api", () => ({ api: { loop: { markets: "loop.markets", rateHistory: "loop.rateHistory" } } }))
vi.mock("@/app/lib/network-mode/server", () => ({ isSandboxRequest: async () => false }))
vi.mock("@/app/lib/data/providers/borrow", () => ({ fetchBorrowPage: async () => null }))

const market = (id: string, swapFeeApr: number) =>
  ({
    id,
    category: "stable",
    netApyAtMax: 0.2,
    status: "active",
    chainId: 11155111,
    poolSlug: id,
    tvlUsd: 1_000_000,
    pairLabel: id.toUpperCase(),
    token0: { symbol: "USDC", address: "0x01" },
    token1: { symbol: "USDT", address: "0x02" },
    debt: { symbol: "GHO", reserveId: "7", borrowApy: 0.04, address: "0x03" },
    maxLeverage: 5,
    swapFeeApr,
    bands: [{ slug: `${id}-band`, maxLeverage: 5, swapFeeApr }],
  }) as unknown as LoopMarket

const markets = [market("a", 0.1), market("b", 0.12), market("c", 0.08)]
vi.mock("@/app/lib/loop-system/data", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loopMarketsFromRows: () => markets,
}))

const now = Math.floor(Date.now() / 1000)
const history = (slug: string, fees: number[]) => ({
  slug,
  reserveId: "7",
  points: fees.map((fee, index) => ({ t: now - (fees.length - index) * DAY, swapFeeAprPct: fee, borrowAprPct: 4 })),
})
const query = vi.fn(async (name: string) =>
  name === "loop.rateHistory" ? [history("a-band", [10, 14, 9]), history("b-band", [12, 8, 13, 11])] : [],
)
vi.mock("@/app/lib/convex/server-client", () => ({ publicConvexClient: () => ({ query }), isNoDeploymentError: () => false }))

describe("the Loop page's Featured lines on a chain", () => {
  it("draws each market's own stored history and no line for a market without one", async () => {
    const { fetchLoopPage } = await import("../data-server")
    const page = await fetchLoopPage()
    const series = new Map(page.featured.map((card) => [card.marketId, card.series]))
    expect(series.get("a")?.values).toHaveLength(4)
    expect(series.get("b")?.values).toHaveLength(5)
    expect(series.get("a")?.seeded).toBe(false)
    expect(series.get("c")?.values).toEqual([])
    expect(query).toHaveBeenCalledWith("loop.rateHistory", expect.anything())
  })
})
