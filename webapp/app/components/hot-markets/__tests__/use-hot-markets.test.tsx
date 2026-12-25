import { act, cleanup, renderHook } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  mode: "ethereum-sepolia" as string,
  subscribed: [] as Array<{ name: string; args: unknown }>,
  readOnce: [] as string[],
  sessions: null as unknown,
}))

const SNAPSHOT_ROWS = [
  { chainId: 11155111, scope: "lend", slug: "usdc", symbol: "USDC", hubLabel: "Ethereum Hub", supplyApyPct: 5.22, suppliedUsd: 2e6, tvlUsd: 2e6 },
  { chainId: 11155111, scope: "pool", slug: "weth-usdc", visuals: [{ symbol: "WETH" }, { symbol: "USDC" }], supplyApyPct: 14.2, suppliedUsd: 0, tvlUsd: 3e6 },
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

const rowsFor = (name: string) =>
  name === "loop:markets"
    ? LOOP_ROWS
    : name === "markets:listMarketSnapshots"
      ? SNAPSHOT_ROWS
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
const copies = vi.hoisted(() => ({ answer: "ready" as "loading" | "ready" }))
vi.mock("@/app/lib/convex/public-reads", () => ({
  usePublicRead: (name: string, args: unknown) =>
    args === null ? null : copies.answer === "ready" ? { status: "ready", value: rowsFor(name) } : { status: "loading" },
}))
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

import { fixtureFeeAprPct } from "@/app/lib/market-fixtures"
import { useHotMarkets } from "../use-hot-markets"

beforeEach(() => {
  Object.assign(state, {
    mode: "ethereum-sepolia",
    subscribed: [],
    readOnce: [],
    sessions: null,
  })
})
afterEach(() => cleanup())

// R9: a list page ranks every kind without hydrating the other products' sessions.
describe("useHotMarkets on a chain", () => {
  it("ranks the rows of the pages' CDN copies, asking Convex only for the stored trends", async () => {
    copies.answer = "loading"
    const { result, rerender } = renderHook(() => useHotMarkets())
    expect(result.current.loading).toBe(true)
    copies.answer = "ready"
    rerender()
    await act(async () => {})
    expect(result.current.loading).toBe(false)
    expect(state.subscribed).toEqual([])
    expect([...new Set(state.readOnce)].sort()).toEqual(["loop:rateHistory", "markets:getLendSparklines"])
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

  // S7-93: on a test network the rail shows the lists' own figures (lib/market-fixtures), with a line that ends on them.
  it("shows the test network's fee APY and a line that ends on it, in APY order", async () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET_FIXTURES", "on")
    try {
      const { result } = renderHook(() => useHotMarkets())
      await act(async () => {})
      await act(async () => {})
      const borrow = result.current.markets.find((entry) => entry.product === "borrow")
      expect(borrow?.apyPct).toBeCloseTo(Math.expm1(fixtureFeeAprPct(11155111, "WETH", "USDC")! / 100) * 100, 9)
      expect(borrow?.series?.at(-1)).toBeCloseTo(borrow!.apyPct, 9)
      const apys = result.current.markets.map((entry) => entry.apyPct)
      expect([...apys].sort((a, b) => b - a)).toEqual(apys)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("shows the chain's own fee APY with the switch off", async () => {
    const { result } = renderHook(() => useHotMarkets())
    await act(async () => {})
    await act(async () => {})
    expect(result.current.markets.find((entry) => entry.product === "borrow")?.apyPct).toBeCloseTo(Math.expm1(0.142) * 100, 10)
  })
})

const sandboxSessions = (loaded: boolean) => ({
  lend: {
    positionsLoaded: loaded,
    state: {
      markets: {
        usdc: { asset: { symbol: "USDC" }, supplyApy: 0.05, totalSuppliedUsd: 1e6, totalSupplied: 1e6, assetPriceUsd: 1, status: "active" },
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
  // A refresh listed the seed catalog's markets, then swapped to the hydrated ones.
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
            usdc: { asset: { symbol: "USDC" }, supplyApy: 0.05, totalSuppliedUsd: 1e6, totalSupplied: 1e6, assetPriceUsd: 1, status: "active" },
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
    // The Sandbox keeps exactly what it drew: no row is a test network's stand-in.
    expect(result.current.markets.some((entry) => entry.fixture)).toBe(false)
  })

  it("draws its rows in the first frame of a page opened after the trends were read once", async () => {
    state.mode = "sandbox"
    state.sessions = sandboxSessions(true)
    const first = renderHook(() => useHotMarkets())
    await act(async () => {})
    await act(async () => {})
    expect(first.result.current.loading).toBe(false)
    const shown = first.result.current.markets.map((entry) => `${entry.id}:${entry.series?.join(",")}`)
    first.unmount()
    state.readOnce = []
    const again = renderHook(() => useHotMarkets())
    // No frame of placeholders: the same rows and lines at once.
    expect(again.result.current.loading).toBe(false)
    expect(again.result.current.markets.map((entry) => `${entry.id}:${entry.series?.join(",")}`)).toEqual(shown)
    // The trends are still read again for this page.
    await act(async () => {})
    expect(state.readOnce).toEqual(["markets:getLendSparklines"])
  })

  it("keeps each network's trends apart", async () => {
    state.mode = "sandbox"
    state.sessions = sandboxSessions(true)
    const sandbox = renderHook(() => useHotMarkets(["lend"]))
    await act(async () => {})
    await act(async () => {})
    sandbox.unmount()
    // The same slug on a chain has not been read yet: its row waits for its own trend.
    state.mode = "base-sepolia"
    copies.answer = "ready"
    const chain = renderHook(() => useHotMarkets(["lend"]))
    expect(chain.result.current.loading).toBe(true)
  })
})
