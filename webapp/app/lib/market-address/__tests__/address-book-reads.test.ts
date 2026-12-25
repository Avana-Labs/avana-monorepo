import { beforeEach, describe, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"

const SEPOLIA = 11155111

const state = vi.hoisted(() => ({
  calls: [] as string[],
  shared: new Map<string, Promise<unknown>>(),
  failLoops: false,
  failAll: false,
  rows: [] as unknown[],
  afterPage: [] as Array<() => Promise<void>>,
}))

vi.mock("next/server", () => ({ after: (work: () => Promise<void>) => void state.afterPage.push(work) }))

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

async function pageSent() {
  for (const work of state.afterPage.splice(0)) await work()
}

const NEW_POOL = "/borrow/sepolia/collateral/uniswap-v3-stable/aaa-bbb"

describe("the chain's address book", () => {
  beforeEach(() => {
    state.calls.length = 0
    state.afterPage.length = 0
    state.shared.clear()
    state.failLoops = false
    state.failAll = false
    state.rows = [pool("sepolia-market-9-1", "AAA / BBB")]
  })

  it("never makes a page wait for the chain: the lists are read after it is sent, once for many views", async () => {
    const { loadChainMarketAddresses } = await freshServer()
    for (let view = 0; view < 10; view++) await expect(loadChainMarketAddresses()).resolves.toEqual([])
    expect(state.calls).toEqual([])
    await pageSent()
    expect(state.calls.sort()).toEqual(["collateralMarkets:list", "loop:markets", "markets:listMarketSnapshots"])
  })

  it("gives later pages only the addresses the app does not ship with", async () => {
    const { loadChainMarketAddresses } = await freshServer()
    await loadChainMarketAddresses()
    await pageSent()
    await expect(loadChainMarketAddresses()).resolves.toEqual([{ kind: "pool", id: "sepolia-market-9-1", path: NEW_POOL }])
  })

  it("finds a listed market with no read at all", async () => {
    const { lookUpMarketAddress } = await freshServer()
    await expect(lookUpMarketAddress("earn", "sepolia", "/earn/sepolia/usdc")).resolves.toEqual({
      found: true,
      id: "sepolia-ethereum-usdc",
    })
    expect(state.calls).toEqual([])
  })

  it("reads the chain now for an address listed since", async () => {
    const { lookUpMarketAddress } = await freshServer()
    await expect(lookUpMarketAddress("pool", "sepolia", NEW_POOL)).resolves.toEqual({ found: true, id: "sepolia-market-9-1" })
    expect(state.calls).toHaveLength(3)
  })

  it("never keeps a book read while the Loop list failed", async () => {
    state.failLoops = true
    const { loadChainMarketAddresses } = await freshServer()
    await loadChainMarketAddresses()
    await pageSent()
    expect((await loadChainMarketAddresses()).map((entry) => entry.id)).toContain("sepolia-market-9-1")
    expect(state.shared.size).toBe(0)
  })

  it("says market data is unavailable, not that the market does not exist, when the chain cannot be read", async () => {
    state.failAll = true
    const { loadChainMarketAddresses, lookUpMarketAddress } = await freshServer()
    await expect(loadChainMarketAddresses()).resolves.toEqual([])
    await expect(lookUpMarketAddress("pool", "sepolia", NEW_POOL)).rejects.toThrow("Market data is unavailable")
    expect(state.shared.size).toBe(0)
  })
})
