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

// A list page ranks every kind without hydrating the other products' sessions.
describe("useHotMarkets on a chain", () => {

  // On a test network the rail shows the lists' own figures (lib/market-fixtures), with a line that ends on them.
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

describe("useHotMarkets after a refresh", () => {
  afterEach(() => window.localStorage.clear())

  it("shows the list this device last showed while the sources load again", async () => {
    state.mode = "sandbox"
    state.sessions = sandboxSessions(true)
    const first = renderHook(() => useHotMarkets(["lend"]))
    await act(async () => {})
    await act(async () => {})
    const shown = first.result.current.markets.map((entry) => entry.id)
    expect(shown.length).toBeGreaterThan(0)
    first.unmount()

    state.sessions = sandboxSessions(false)
    const again = renderHook(() => useHotMarkets(["lend"]))
    expect(again.result.current.loading).toBe(false)
    expect(again.result.current.markets.map((entry) => entry.id)).toEqual(shown)
  })

  it("waits on a first visit", () => {
    state.mode = "sandbox"
    state.sessions = sandboxSessions(false)
    const { result } = renderHook(() => useHotMarkets(["lend"]))
    expect(result.current.loading).toBe(true)
  })
})
