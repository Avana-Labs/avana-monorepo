import { act, cleanup, renderHook } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  pathname: "/lend",
  mode: "ethereum-sepolia" as string,
  subscribed: [] as Array<{ name: string; args: unknown }>,
  readOnce: [] as string[],
  sessions: null as unknown,
  spanDays: null as number | null,
}))

const SNAPSHOT_ROWS = [
  { scope: "lend", slug: "usdc", symbol: "USDC", hubLabel: "Ethereum Hub", supplyApyPct: 5.22, suppliedUsd: 2e6, tvlUsd: 2e6 },
  { scope: "pool", slug: "weth-usdc", visuals: [{ symbol: "WETH" }, { symbol: "USDC" }], supplyApyPct: 14.2, suppliedUsd: 0, tvlUsd: 3e6 },
]
const LOOP_ROWS = [
  {
    chainId: 11155111,
    integrationId: 1,
    marketId: "7",
    slug: "weth-usdc",
    name: "WETH / USDC",
    kind: "full-range",
    active: true,
    poolId: "0x01",
    hook: "0x02",
    pair: {
      tokens: ["0x00000000000000000000000000000000000000a1", "0x00000000000000000000000000000000000000b2"],
      symbols: ["WETH", "USDC"],
      decimals: [18, 6],
    },
    feeType: "VolatilePair",
    tvlUsd: 3e6,
    swapFeeAprPct: 9,
    donations24hUsd: 0,
    borrow: [{ reserveId: "3", asset: "0x00000000000000000000000000000000000000c3", symbol: "GHO", borrowApyPct: 4 }],
    borrowApyPct: 4,
    maxLtvPct: 75,
    band: { lower: -887220, upper: 887220 },
  },
]

/** A market's daily TVL series (`markets.getPoolHeroSeries`) whose stored days start `days` before today. */
const daySeries = (days: number) => ({
  id: "x",
  label: "tvl",
  points: Array.from({ length: days + 1 }, (_, index) => ({
    t: new Date(Date.UTC(2026, 11, 3) - (days - index) * 86_400_000).toISOString().slice(0, 10),
    v: 1 + index,
  })),
})

const rowsFor = (name: string) =>
  name === "loop:markets"
    ? LOOP_ROWS
    : name === "markets:listMarketSnapshots"
      ? SNAPSHOT_ROWS
      : name === "markets:getPoolHeroSeries" && state.spanDays !== null
        ? daySeries(state.spanDays)
        : []

vi.mock("convex/react", () => ({
  useQueries: () => ({}),
  useQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined
    const name = getFunctionName(ref as never)
    state.subscribed.push({ name, args })
    return rowsFor(name)
  },
  useConvex: () => ({
    query: async (ref: unknown) => {
      const name = getFunctionName(ref as never)
      state.readOnce.push(name)
      return rowsFor(name)
    },
  }),
}))
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/network-mode/client", () => ({
  useNetworkMode: () => state.mode,
  useIsSandbox: () => state.mode === "sandbox",
  useNetworkModeUndeployed: () => false,
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useLendSessionContextOptional: () => (state.sessions as { lend?: unknown } | null)?.lend ?? null,
  useBorrowSessionContextOptional: () => (state.sessions as { borrow?: unknown } | null)?.borrow ?? null,
  useLoopSessionContextOptional: () => (state.sessions as { loop?: unknown } | null)?.loop ?? null,
}))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ useCanonicalPriceFor: () => () => undefined }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("../use-umbrella-markets", () => ({
  useUmbrellaMarkets: () => ({
    markets: [{ id: "gho", symbol: "GHO", apyPct: 7.8, tvlUsd: 25e6, active: true }],
    loading: false,
  }),
}))

import { useHotMarkets } from "../use-hot-markets"

beforeEach(() => {
  Object.assign(state, {
    pathname: "/lend",
    mode: "ethereum-sepolia",
    subscribed: [],
    readOnce: [],
    sessions: null,
    spanDays: null,
  })
})
afterEach(() => cleanup())

// Josue (2 Dec 2026), R9: a list page ranks every kind without hydrating the other products' sessions.
describe("useHotMarkets on a chain", () => {
  it("shares the page's market snapshots and reads the Loop markets once on Lend", async () => {
    const { result } = renderHook(() => useHotMarkets())
    expect(result.current.loading).toBe(true)
    await act(async () => {})
    expect(result.current.loading).toBe(false)
    expect(state.subscribed.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(["markets:listMarketSnapshots"]),
    )
    expect(state.subscribed.some((entry) => entry.name === "loop:markets")).toBe(false)
    expect(state.readOnce).toContain("loop:markets")
    const markets = result.current.markets
    expect(markets.map((entry) => `${entry.product}:${entry.id}`).sort()).toEqual([
      "borrow:weth-usdc",
      "lend:usdc",
      "loop:weth-usdc--gho",
      "umbrella:gho",
    ])
    const apys = markets.map((entry) => entry.apyPct)
    expect([...apys].sort((a, b) => b - a)).toEqual(apys)
    // P17: every row has its icon and a trend line, a level one where no history is stored.
    expect(markets.every((entry) => (entry.series?.length ?? 0) >= 2)).toBe(true)
    expect(markets.find((entry) => entry.product === "loop")?.iconSymbols).toEqual(["WETH", "USDC"])
    // P34b: four rows; a pool's and a Loop's caption is its deposits, so they carry no price.
    expect(markets).toHaveLength(4)
    expect(markets.find((entry) => entry.product === "borrow")?.priceUsd).toBeUndefined()
    expect(markets.find((entry) => entry.product === "loop")?.tvlUsd).toBe(3e6)
  })

  // M34: until a market has 14 days of history, its Loop or Borrow row shows a preview built from configured rates.
  it("shows a young Loop and Borrow market's preview line and APY, listed by the APY shown", async () => {
    state.spanDays = 3
    const { result } = renderHook(() => useHotMarkets())
    await act(async () => {})
    await act(async () => {})
    expect(state.readOnce).toContain("markets:getPoolHeroSeries")
    const markets = result.current.markets
    const loop = markets.find((entry) => entry.product === "loop")
    const borrow = markets.find((entry) => entry.product === "borrow")
    expect(loop?.preview).toBe(true)
    expect(borrow?.preview).toBe(true)
    // WETH/USDC's configured fee APR (the Sandbox pool table), not the pool's 14.2% of the last 24 h.
    expect(borrow?.apyPct).toBeCloseTo(29.6, 9)
    expect(borrow?.series?.at(-1)).toBeCloseTo(29.6, 9)
    // A Lend market keeps its own rate; with no move stored yet it draws the preview line to it.
    const lend = markets.find((entry) => entry.product === "lend")
    expect(lend?.preview).toBe(true)
    expect(lend?.series?.at(-1)).toBeCloseTo(lend!.apyPct, 9)
    const apys = markets.map((entry) => entry.apyPct)
    expect([...apys].sort((a, b) => b - a)).toEqual(apys)
  })

  it("keeps real data for a market with 14 days of history", async () => {
    state.spanDays = 14
    const { result } = renderHook(() => useHotMarkets())
    await act(async () => {})
    await act(async () => {})
    const kept = result.current.markets.filter((entry) => entry.product === "loop" || entry.product === "borrow")
    expect(kept).toHaveLength(2)
    expect(kept.some((entry) => entry.preview)).toBe(false)
    expect(result.current.markets.find((entry) => entry.product === "borrow")?.apyPct).toBe(14.2)
  })

  it("shares the Loop page's own Loop subscription", async () => {
    state.pathname = "/loop"
    renderHook(() => useHotMarkets())
    await act(async () => {})
    expect(state.subscribed.some((entry) => entry.name === "loop:markets")).toBe(true)
    expect(state.readOnce).not.toContain("loop:markets")
  })
})

const sandboxSessions = (loaded: boolean) => ({
  lend: {
    positionsLoaded: loaded,
    state: {
      markets: {
        usdc: { asset: { symbol: "USDC" }, totalApy: 0.05, totalSuppliedUsd: 1e6, totalSupplied: 1e6, assetPriceUsd: 1, status: "active" },
      },
    },
  },
  borrow: {
    positionsLoaded: loaded,
    marketSummaries: [
      { id: "p1", name: "WBTC / USDC", venue: "Uniswap v2", aprMax: 9.8, tvlUsd: 2e6, constituents: [{ symbol: "WBTC" }, { symbol: "USDC" }] },
    ],
  },
  loop: { markets: [], marketsLoaded: loaded },
})

describe("useHotMarkets in Sandbox", () => {
  // Josue (21 Dec 2026): a refresh listed the seed catalog's markets, then swapped to the hydrated ones.
  it("holds its rows until the Sandbox's sessions have hydrated", async () => {
    state.mode = "sandbox"
    state.sessions = sandboxSessions(false)
    const { result } = renderHook(() => useHotMarkets())
    await act(async () => {})
    expect(result.current.loading).toBe(true)
  })

  it("ranks the Sandbox's own sessions, reading only Lend's sparklines from its runtime", async () => {
    state.mode = "sandbox"
    state.sessions = {
      lend: {
        positionsLoaded: true,
        state: {
          markets: {
            usdc: { asset: { symbol: "USDC" }, totalApy: 0.05, totalSuppliedUsd: 1e6, totalSupplied: 1e6, assetPriceUsd: 1, status: "active" },
          },
        },
      },
      borrow: {
        positionsLoaded: true,
        marketSummaries: [
          { id: "p1", name: "WBTC / USDC", venue: "Uniswap v2", aprMax: 9.8, tvlUsd: 2e6, constituents: [{ symbol: "WBTC" }, { symbol: "USDC" }] },
        ],
      },
      loop: { markets: [], marketsLoaded: true },
    }
    const { result } = renderHook(() => useHotMarkets())
    await act(async () => {})
    expect(result.current.loading).toBe(false)
    expect(state.subscribed).toEqual([])
    expect([...new Set(state.readOnce)]).toEqual(["markets:getLendSparklines"])
    expect(result.current.markets.map((entry) => entry.id)).toEqual(["p1", "gho", "usdc"])
    // P34b: the Lend row's caption reads the session's asset price, as the Lend page does.
    expect(result.current.markets.find((entry) => entry.id === "usdc")?.priceUsd).toBe(1)
    expect(result.current.markets.every((entry) => (entry.series?.length ?? 0) >= 2)).toBe(true)
    // M34: the Sandbox keeps exactly what it drew; no row reads as a preview.
    expect(result.current.markets.some((entry) => entry.preview)).toBe(false)
  })
})
