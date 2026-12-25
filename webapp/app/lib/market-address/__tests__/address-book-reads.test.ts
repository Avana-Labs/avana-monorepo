import { beforeEach, describe, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"

const SEPOLIA = 11155111

const state = vi.hoisted(() => ({
  calls: [] as string[],
  shared: new Map<string, Promise<unknown>>(),
  failLoops: false,
  failAll: false,
  rows: [] as unknown[],
}))

vi.mock("next/cache", () => ({
  // The shared copy every render and server instance reads: one entry per key, a failed read not kept.
  unstable_cache: (read: () => Promise<unknown>, keyParts: readonly string[]) => () => {
    const key = JSON.stringify(keyParts)
    const kept = state.shared.get(key)
    if (kept) return kept
    const value = read()
    state.shared.set(key, value)
    value.catch(() => state.shared.delete(key))
    return value
  },
}))
vi.mock("@/app/lib/network-mode/server", () => ({
  readNetworkMode: async () => "ethereum-sepolia",
  withNetworkMode: (_mode: string, read: () => Promise<unknown>) => read(),
}))
vi.mock("@/app/lib/detail-page/report-server-fetch-failure", () => ({ reportServerFetchFailure: vi.fn() }))
vi.mock("@/app/lib/convex/server-client", () => ({
  isNoDeploymentError: () => false,
  scopedPublicConvexClient: async () => ({
    scopeKey: "ethereum-sepolia:test",
    client: {
      async query(ref: Parameters<typeof getFunctionName>[0]) {
        const name = getFunctionName(ref)
        state.calls.push(name)
        if (state.failAll) throw new Error("chain unreachable")
        if (name === "markets:listMarketSnapshots") return state.rows
        if (name === "loop:markets") {
          if (state.failLoops) throw new Error("loop list unreachable")
          return []
        }
        if (name === "collateralMarkets:list") return [{ slug: "sepolia-market-1-1", name: "GHO / USDC 0.05%" }]
        throw new Error(`unexpected read ${name}`)
      },
    },
  }),
}))

const pool = (slug: string, symbol: string) => ({
  scope: "pool",
  slug,
  chainId: SEPOLIA,
  symbol,
  spokeId: "0xabc",
  spokeName: "Uniswap v3 Stable LPs",
})

async function freshServer() {
  vi.resetModules()
  return import("@/app/lib/market-address/server")
}

describe("the chain's address book", () => {
  beforeEach(() => {
    state.calls.length = 0
    state.shared.clear()
    state.failLoops = false
    state.failAll = false
    state.rows = [pool("sepolia-market-1-1", "GHO / USDC"), pool("sepolia-market-1-3", "WETH / USDC")]
  })

  it("reads the chain's lists once for many page views, not once per view", async () => {
    const { loadChainMarketAddresses } = await freshServer()
    for (let view = 0; view < 10; view++) await loadChainMarketAddresses()
    expect(state.calls.sort()).toEqual(["collateralMarkets:list", "loop:markets", "markets:listMarketSnapshots"])
  })

  it("finds a detail page's market from the shared copy, with no read of its own", async () => {
    const { loadChainMarketAddresses, lookUpMarketAddress } = await freshServer()
    await loadChainMarketAddresses()
    state.calls.length = 0
    for (let view = 0; view < 5; view++) {
      await expect(lookUpMarketAddress("pool", "sepolia", "/borrow/sepolia/collateral/uniswap-v3-stable/weth-usdc")).resolves.toEqual({
        found: true,
        id: "sepolia-market-1-3",
      })
    }
    expect(state.calls).toEqual([])
  })

  it("reads the chain again for an address the shared copy does not hold yet", async () => {
    const { loadChainMarketAddresses, lookUpMarketAddress } = await freshServer()
    await loadChainMarketAddresses()
    state.rows = [...state.rows, pool("sepolia-market-1-4", "DAI / USDC")]
    state.calls.length = 0
    await expect(lookUpMarketAddress("pool", "sepolia", "/borrow/sepolia/collateral/uniswap-v3-stable/dai-usdc")).resolves.toEqual({
      found: true,
      id: "sepolia-market-1-4",
    })
    expect(state.calls).toHaveLength(3)
  })

  it("never keeps a book read while the Loop list failed", async () => {
    state.failLoops = true
    const { loadChainMarketAddresses } = await freshServer()
    const entries = await loadChainMarketAddresses()
    expect(entries.map((entry) => entry.id)).toContain("sepolia-market-1-3")
    expect(state.shared.size).toBe(0)
  })

  it("says market data is unavailable, not that the market does not exist, when the chain cannot be read", async () => {
    state.failAll = true
    const { loadChainMarketAddresses, lookUpMarketAddress } = await freshServer()
    await expect(loadChainMarketAddresses()).resolves.toEqual([])
    await expect(lookUpMarketAddress("pool", "sepolia", "/borrow/sepolia/collateral/uniswap-v3-stable/weth-usdc")).rejects.toThrow(
      "Market data is unavailable",
    )
    expect(state.shared.size).toBe(0)
  })
})
